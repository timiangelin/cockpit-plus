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

// field / type names that may carry a posted speed limit or a recognised sign
const TERMS = /(speed_?limit|speedlimitinfo|legalspeed|maxspeed|permittedspeed|trafficsign|roadsign|signrecognition|\bsli\b|slinfo|slaInfo|isa(info|status)|kafas)/i;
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

function scan(dataDir) {
    const cat = readCatalog();
    if (!cat) return { ok: false, error: 'catalog not readable', matches: [] };
    const matches = scanText(cat.text);
    const lines = ['# sli-scan ' + new Date().toISOString() + ' ' + cat.file + ' (' + cat.text.length + ' bytes)']
        .concat(matches.map((x, i) => (i + 1) + '\t' + x.iface + '\t' + x.field));
    const body = lines.join('\n') + '\n';
    const targets = ['/tmp/sli-scan.txt'];
    if (dataDir) targets.unshift(path.join(dataDir, 'sli-scan.txt'));
    let savedPath = null;
    for (let i = 0; i < targets.length; i++) {
        try { fs.writeFileSync(targets[i], body); if (!savedPath) savedPath = targets[i]; } catch (e) { /* best effort */ }
    }
    return { ok: true, file: cat.file, size: cat.text.length, matches, savedPath };
}

module.exports = { scan, scanText, TERMS };
