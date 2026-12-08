'use strict';
/**
 * cam_scan.js - looks for the recognised speed limit inside the front camera (KAFAS), READ-ONLY.
 *
 * Everything goes through the app's ReadOnlyDiag (22 ReadDataByIdentifier only).
 *   1. discover: 22 F1 50 to all units (which addresses answer)
 *   2. scan: every identifier in the usual BMW data ranges of the camera, 8 per request
 *      (a batch with an answer is read again one by one so each identifier's data is known)
 *   3. watch: the identifiers with a byte that looks like a limit (20..130, step 10) are read again
 *      every few seconds; a byte that follows the signs (30 -> 50 -> 30 ...) is the one we want.
 * Results: dataDir/cam-scan.txt (and /tmp/cam-scan.txt).
 */
const fs = require('fs');
const path = require('path');

const PLAUS = new Set([20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130]);
const RANGES = [[0x4000, 0x4FFF], [0xD000, 0xDFFF], [0x5000, 0x5FFF], [0x2000, 0x2FFF]];
const CAMERA = 0x5D;              // KAFAS on G-series
const WATCH_PER_TICK = 40;
const h = (n, w) => n.toString(16).toUpperCase().padStart(w || 2, '0');

class CamScan {
    constructor(link, log, dataDir, ecu) {
        this.link = link;
        this.log = log;
        this.dataDir = dataDir;
        this.ecu = ecu || CAMERA;
        this.state = 'idle';
        this.msg = '';
        this.units = [];
        this.done = 0;
        this.total = RANGES.reduce((a, r) => a + (r[1] - r[0] + 1), 0);
        this.found = new Map();       // did -> bytes
        this.refused = {};            // nrc -> count
        this.cands = new Map();       // 'did:idx' -> { did, idx, cur, seen: [], changes }
        this.watchPos = 0;
        this.ticks = 0;
        this.stopped = false;
        this.batch = 8;
    }

    async start() {
        if (this.state !== 'idle' && this.state !== 'error' && this.state !== 'stopped') return;
        this.stopped = false;
        try {
            if (!this.link || !this.link.available) { this._fail('legatura de diagnoza indisponibila'); return; }
            this.state = 'discover';
            const units = await this._ask(() => this.link.discover()).catch(() => null);
            this.units = units ? Array.from(units.keys()).sort((a, b) => a - b) : [];
            if (this.units.length && this.units.indexOf(this.ecu) < 0) this.msg = 'camera ' + h(this.ecu) + ' nu apare in lista, incerc oricum';
            if (this.link.wake) this.link.wake(this.ecu);
            this.state = 'scan';
            for (const r of RANGES) {
                for (let d = r[0]; d <= r[1] && !this.stopped; d += this.batch) {
                    const dids = [];
                    for (let k = d; k < d + this.batch && k <= r[1]; k++) dids.push(k);
                    const res = await this._readBatch(dids);
                    if (res === 'abort') return;
                    this.done += dids.length;
                }
                if (this.stopped) break;
                this._save();
            }
            this._buildCands();
            this._save();
            if (this.stopped) { this.state = 'stopped'; return; }
            this.state = this.cands.size ? 'watch' : 'done';
        } catch (e) {
            this._fail(String(e && e.message || e));
        }
    }

    /** A request through a busy transport (another app on the line): wait and ask again, up to ~1 min. */
    async _ask(fn) {
        for (let i = 0; ; i++) {
            try { const r = await fn(); this.busyWait = 0; return r; } catch (e) {
                const m = String(e && e.message || e);
                if (!/TEMPORARILY|BUSY|busy/.test(m) || i >= 30 || this.stopped) throw e;
                this.busyWait = i + 1;
                this.busyTotal = (this.busyTotal || 0) + 1;
                await new Promise((res) => setTimeout(res, 2000));
            }
        }
    }

    async _readBatch(dids) {
        const r = await this._ask(() => this.link.readMany(this.ecu, dids, 1500));
        if (r === undefined) return 'abort';
        if (!r) {
            if (this.link.silent && this.link.silent(this.ecu)) {
                this._fail('camera ' + h(this.ecu) + ' nu raspunde');
                return 'abort';
            }
            return 'none';
        }
        if (r[0] === 0x7F) {
            const nrc = r[2];
            // a unit that takes only one identifier per request: go on one by one
            if ((nrc === 0x13 || nrc === 0x14) && this.batch > 1) {
                this.batch = 1;
                for (const did of dids) { if (await this._readOne(did) === 'abort') return 'abort'; }
                return 'ok';
            }
            if (nrc !== 0x31) this.refused[h(nrc)] = (this.refused[h(nrc)] || 0) + 1;
            return 'none';
        }
        if (r[0] === 0x62) {
            if (dids.length === 1) { this.found.set(dids[0], r.slice(3)); return 'ok'; }
            for (const did of dids) { if (await this._readOne(did) === 'abort') return 'abort'; }
        }
        return 'ok';
    }

    async _readOne(did) {
        const r = await this._ask(() => this.link.read(this.ecu, did, 1500));
        if (r === undefined) return 'abort';
        if (r && r[0] === 0x62 && ((r[1] << 8) | r[2]) === did) this.found.set(did, r.slice(3));
        else if (r && r[0] === 0x7F && r[2] !== 0x31) this.refused[h(r[2])] = (this.refused[h(r[2])] || 0) + 1;
        return 'ok';
    }

    _buildCands() {
        this.cands.clear();
        this.found.forEach((bytes, did) => {
            bytes.forEach((b, idx) => {
                if (idx < 64 && PLAUS.has(b)) this.cands.set(did + ':' + idx, { did, idx, cur: b, seen: [b], changes: 0 });
            });
        });
    }

    /** One watch round: called every ~2 s by the UI while the diagnostics page is open. */
    async watchTick() {
        if (this.state !== 'watch' || this._watching) return;
        this._watching = true;
        try {
            const dids = Array.from(new Set(Array.from(this.cands.values()).map((c) => c.did)));
            if (!dids.length) return;
            const slice = [];
            for (let i = 0; i < Math.min(WATCH_PER_TICK, dids.length); i++) slice.push(dids[(this.watchPos + i) % dids.length]);
            this.watchPos = (this.watchPos + slice.length) % dids.length;
            for (const did of slice) {
                let r;
                try { r = await this._ask(() => this.link.read(this.ecu, did, 1500)); } catch (e) { continue; }
                if (r === undefined) return;
                if (!r || r[0] !== 0x62) continue;
                const bytes = r.slice(3);
                this.found.set(did, bytes);
                this.cands.forEach((c) => {
                    if (c.did !== did) return;
                    const b = bytes[c.idx];
                    if (b === undefined || b === c.cur) return;
                    c.changes++;
                    c.cur = b;
                    if (PLAUS.has(b) && c.seen[c.seen.length - 1] !== b) { c.seen.push(b); if (c.seen.length > 8) c.seen.shift(); }
                });
            }
            if (++this.ticks % 5 === 0) this._save();
        } finally { this._watching = false; }
    }

    stop() { this.stopped = true; if (this.state === 'watch') { this.state = 'stopped'; this._save(); } }

    /** Best candidates: bytes that moved between limit-like values, but not a counter. */
    ranked() {
        const list = Array.from(this.cands.values());
        const score = (c) => {
            const distinct = new Set(c.seen).size;
            const allPlaus = PLAUS.has(c.cur) ? 1 : 0;
            const noisy = c.changes > 20 ? -5 : 0;
            return distinct * 10 + allPlaus + noisy;
        };
        return list.sort((a, b) => score(b) - score(a));
    }

    rows() {
        const ecu = h(this.ecu);
        const pct = Math.floor(this.done * 100 / this.total);
        const units = this.units.length ? 'unitati: ' + this.units.map((u) => h(u)).join(' ') : '';
        switch (this.state) {
        case 'idle': return ['Camera ' + ecu + ': apasa butonul de scanare', 'doar citire (22), dureaza cateva minute'];
        case 'discover': return ['Camera ' + ecu + ': caut unitatile...', ' '];
        case 'scan': return ['Camera ' + ecu + ': scanez ' + pct + '% | ' + this.found.size + ' identificatori' +
            (this.busyWait ? ' | linie ocupata, astept (' + this.busyWait + ')' : ''),
            (this.msg ? this.msg + ' | ' : '') + units];
        case 'error': return ['Camera ' + ecu + ': ' + (/TEMPORARILY/.test(this.msg) ? 'linia de diagnoza e ocupata de alta aplicatie' : this.msg),
            (/TEMPORARILY/.test(this.msg) ? 'opreste Ambient config si incearca din nou | ' : '') + (units || ' ')];
        case 'done': return ['Camera ' + ecu + ': ' + this.found.size + ' identificatori, niciun candidat', refusedText(this.refused) || units || ' '];
        default: {
            const top = this.ranked().slice(0, 5).map((c) => h(c.did, 4) + '[' + c.idx + ']=' + c.cur + (c.seen.length > 1 ? ' (' + c.seen.join('>') + ')' : ''));
            const head = this.state === 'stopped' ? 'oprit' : 'urmaresc';
            return ['Camera ' + ecu + ': ' + head + ' ' + this.cands.size + ' candidati din ' + this.found.size + ' id.', top.join('  ') || ' '];
        }
        }
    }

    _fail(msg) { this.state = 'error'; this.msg = msg; this._save(); if (this.log) this.log.warn('cam-scan: ' + msg); }

    _save() {
        const lines = ['# cam-scan ' + new Date().toISOString() + ' ecu ' + h(this.ecu) + ' state ' + this.state + ' ' + this.msg,
            '# units ' + this.units.map((u) => h(u)).join(' '),
            '# refused ' + refusedText(this.refused),
            '# candidates (did[idx]=current seen changes)'];
        this.ranked().slice(0, 200).forEach((c) => lines.push(h(c.did, 4) + '[' + c.idx + ']=' + c.cur + ' seen ' + c.seen.join('>') + ' ch ' + c.changes));
        lines.push('# identifiers');
        Array.from(this.found.keys()).sort((a, b) => a - b).forEach((d) => lines.push(h(d, 4) + ' ' + this.found.get(d).map((b) => h(b)).join(' ')));
        const text = lines.join('\n') + '\n';
        [this.dataDir && path.join(this.dataDir, 'cam-scan.txt'), '/tmp/cam-scan.txt'].filter(Boolean).forEach((p) => {
            try { fs.writeFileSync(p, text); } catch (e) { /* not writable */ }
        });
    }
}

function refusedText(r) { return Object.keys(r).map((k) => 'NRC ' + k + 'x' + r[k]).join(' '); }

module.exports = { CamScan, PLAUS, RANGES, CAMERA };
