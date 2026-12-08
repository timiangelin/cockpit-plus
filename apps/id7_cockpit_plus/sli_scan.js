'use strict';
/**
 * sli_scan.js - find which SOME/IP interface carries the speed limit (Speed Limit Info).
 *
 * Reads the car's master catalog (/etc/oap/someip/someip-interfaces.json) as plain text and
 * lists every field whose name looks like a speed limit / traffic sign, together with the
 * interface it belongs to (the last "de.bmw.*" name before it in the file). The catalog format
 * does not matter, so this keeps working if BMW changes the layout.
 *
 * Results are also written to <dataDir>/sli-scan.txt and /tmp/sli-scan.txt.
 * Strict Node 8 (no optional chaining, no ??).
 */
const fs = require('fs');
const path = require('path');

const CATALOGS = [
    '/etc/oap/someip/someip-interfaces.json',
    '/etc/oap/someip-interfaces.json',
];

// field / type names that may carry a posted speed limit, a recognised sign or a traffic light
const TERMS = /(speed_?limit|speedlimitinfo|legalspeed|maxspeed|permittedspeed|trafficsign|roadsign|signrecognition|\bsli\b|slinfo|slaInfo|isa(info|status)|kafas|traffic_?light|trafficsignal|signal_?light|lightstate|signalstate|signalphase|redlight|greenlight)/i;
const IFACE = /de\.bmw\.[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+/g;
const TOKEN = /[A-Za-z0-9_]+/g;

function readCatalog() {
    for (let i = 0; i < CATALOGS.length; i++) {
        try {
            const text = fs.readFileSync(CATALOGS[i], 'utf8');
            if (text && text.length) return { file: CATALOGS[i], text };
        } catch (e) { /* try next */ }
    }
    return null;
}

/** [{ iface, field }] unique, interface names in catalog order. */
function scanText(text) {
    // all interface names with their positions
    const ifaces = [];
    let m;
    IFACE.lastIndex = 0;
    while ((m = IFACE.exec(text)) !== null) ifaces.push({ at: m.index, name: m[0] });

    const seen = Object.create(null);
    const out = [];
    let k = 0;
    TOKEN.lastIndex = 0;
    while ((m = TOKEN.exec(text)) !== null) {
        const tok = m[0];
        if (tok.length < 3 || !TERMS.test(tok)) continue;
        while (k + 1 < ifaces.length && ifaces[k + 1].at < m.index) k++;
        const iface = ifaces.length && ifaces[k].at < m.index ? ifaces[k].name : '?';
        const key = iface + '|' + tok;
        if (seen[key]) continue;
        seen[key] = true;
        out.push({ iface, field: tok });
    }
    // interfaces whose own name matches (e.g. de.bmw.dass.SpeedLimitInfo) first
    out.sort((a, b) => {
        const ai = TERMS.test(a.iface) ? 0 : 1, bi = TERMS.test(b.iface) ? 0 : 1;
        return ai - bi;
    });
    return out;
}

/**
 * The catalog parsed as JSON (any layout): every object that names an interface ("de.bmw.x.y")
 * and, inside it, the member names (attributes / events / methods...) that look like a speed limit.
 * [{ iface, members: [{ kind, name }] }]
 */
function structured(text) {
    let db;
    try { db = JSON.parse(text); } catch (e) { return []; }
    const full = /^de\.bmw\.[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+$/;
    const res = [];
    function ifaceName(o) {
        const keys = Object.keys(o);
        for (let i = 0; i < keys.length; i++) {
            const v = o[keys[i]];
            if (typeof v === 'string' && full.test(v) && (keys[i] === 'name' || keys[i] === 'id' || keys[i] === 'interface' || keys[i] === 'fqn')) return v;
        }
        return null;
    }
    function collect(o, kind, out, depth) {
        if (!o || typeof o !== 'object' || depth > 12) return;
        if (Array.isArray(o)) { for (let i = 0; i < o.length; i++) collect(o[i], kind, out, depth + 1); return; }
        if (depth > 0 && ifaceName(o)) return; // a nested interface: not ours
        const n = o.name;
        if (typeof n === 'string' && /^[a-z]/.test(n) && n.indexOf('.') < 0) {
            if (TERMS.test(n)) {
                out.push({ kind: kind || '?', name: n });
            } else {
                // a member whose TYPE is a speed-limit struct (e.g. an output of type DisplaySpeedLimit...Struct)
                const ks = Object.keys(o);
                for (let j = 0; j < ks.length; j++) {
                    const tv = o[ks[j]];
                    if (ks[j] !== 'name' && typeof tv === 'string' && /speed_?limit|trafficsign|traffic_?light/i.test(tv)) {
                        out.push({ kind: (kind || '?') + '(' + tv.split('.').pop() + ')', name: n });
                        break;
                    }
                }
            }
        }
        const keys = Object.keys(o);
        for (let i = 0; i < keys.length; i++) {
            const v = o[keys[i]];
            if (v && typeof v === 'object') collect(v, Array.isArray(v) ? keys[i] : kind, out, depth + 1);
        }
    }
    (function walk(o, depth) {
        if (!o || typeof o !== 'object' || depth > 8) return;
        if (Array.isArray(o)) { for (let i = 0; i < o.length; i++) walk(o[i], depth + 1); return; }
        const name = ifaceName(o);
        if (name) {
            const members = [];
            collect(o, null, members, 0);
            if (members.length) res.push({ iface: name, members });
            return;
        }
        const keys = Object.keys(o);
        for (let i = 0; i < keys.length; i++) {
            const k = keys[i], v = o[k];
            if (full.test(k) && v && typeof v === 'object') { // { "de.bmw.x.Y": { ... } } layout
                const members = [];
                collect(v, null, members, 1);
                if (members.length) res.push({ iface: k, members });
            } else {
                walk(v, depth + 1);
            }
        }
    })(db, 0);
    return res;
}

/** One entry per interface: { iface, count, fields: [lower-case member-like names] }, most matches first. */
function groupByInterface(matches) {
    const by = Object.create(null), order = [];
    for (let i = 0; i < matches.length; i++) {
        const m = matches[i];
        if (!by[m.iface]) { by[m.iface] = { iface: m.iface, count: 0, fields: [] }; order.push(by[m.iface]); }
        const g = by[m.iface];
        g.count++;
        if (/^[a-z]/.test(m.field) && g.fields.indexOf(m.field) < 0) g.fields.push(m.field);
    }
    order.sort((a, b) => b.count - a.count);
    return order;
}

function scan(dataDir) {
    const cat = readCatalog();
    if (!cat) return { ok: false, error: 'catalog not readable', matches: [], groups: [] };
    const matches = scanText(cat.text);
    const tree = structured(cat.text);
    // prefer the parsed view (real attribute / event names); fall back to the plain-text one
    const groups = tree.length
        ? tree.map((t) => ({ iface: t.iface, count: t.members.length, fields: t.members.map((m) => m.kind + ':' + m.name),
            // real SOME/IP members (fields / events / attributes / broadcasts) first; type
            // definitions ("members") and sensor "outputs" cannot be subscribed from an app
            live: t.members.some((m) => !/^(members|outputs|inputs|\?)/.test(m.kind)) }))
            .sort((a, b) => (b.live - a.live) || (b.count - a.count))
        : groupByInterface(matches);
    const lines = ['# sli-scan ' + new Date().toISOString() + ' ' + cat.file + ' (' + cat.text.length + ' bytes)']
        .concat(matches.map((x, i) => (i + 1) + '\t' + x.iface + '\t' + x.field));
    const body = lines.join('\n') + '\n';
    const targets = ['/tmp/sli-scan.txt'];
    if (dataDir) targets.unshift(path.join(dataDir, 'sli-scan.txt'));
    let savedPath = null;
    for (let i = 0; i < targets.length; i++) {
        try { fs.writeFileSync(targets[i], body); if (!savedPath) savedPath = targets[i]; } catch (e) { /* best effort */ }
    }
    return { ok: true, file: cat.file, size: cat.text.length, matches, groups, parsed: tree.length > 0, savedPath };
}

module.exports = { scan, scanText, structured, groupByInterface, TERMS };
