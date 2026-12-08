'use strict';
/**
 * speed_limit.js - the posted speed limit the car shows on the cluster, shared between the
 * signal subscriptions (main.js background) and the renderer (speed digit colour).
 *
 * Sources, best first:
 *   cam : de.bmw.dass.driverassistanceapplications.TrafficSignDisplayControl
 *         field displaySpeedLimitAndNoPassingRestriction (camera + map, what the KOMBI shows)
 *   map : de.bmw.infotainment.navigation.externalize.adasng.CCP event effectiveSpeedLimit
 * Values are decoded defensively: the struct layouts are read from whatever comes in.
 * Strict Node 8.
 */

const state = {
    cam: { limit: null, raw: null, at: 0 },
    map: { limit: null, raw: null, at: 0, unit: null },
    light: { raw: null, at: 0 },
    probe: {},  // extra candidates: name -> latest raw value
};
const listeners = [];
// subscription results from signals.watch (available / error), per source: cam, map, light
const subs = {};

const STALE_MS = 15 * 60 * 1000;

function num(x) {
    if (typeof x === 'number' && isFinite(x)) return x;
    if (typeof x === 'bigint') return Number(x);
    if (typeof x === 'string' && /^\d+(\.\d+)?$/.test(x)) return Number(x);
    return null;
}

/** A plausible posted limit (km/h or mph) from a number or a struct; null when none / invalid. */
function pickLimit(v, depth) {
    const d = depth || 0;
    if (d > 4 || v === null || v === undefined) return null;
    const n = num(v);
    if (n !== null) return n >= 5 && n <= 250 && n % 5 === 0 ? n : null;
    if (typeof v !== 'object') return null;
    const keys = Object.keys(v);
    // preferred member names first
    const pref = ['displaySpeedLimit', 'effectiveSpeedLimit', 'speedLimit', 'speedLimitValue', 'value', 'limit'];
    for (let i = 0; i < pref.length; i++) {
        if (keys.indexOf(pref[i]) >= 0) {
            const r = pickLimit(v[pref[i]], d + 1);
            if (r !== null) return r;
        }
    }
    for (let i = 0; i < keys.length; i++) {
        if (/unit|supplement|type|status|state|reason|quality|count|id$/i.test(keys[i])) continue;
        if (/speed|limit/i.test(keys[i])) {
            const r = pickLimit(v[keys[i]], d + 1);
            if (r !== null) return r;
        }
    }
    return null;
}

function isMph(v) {
    try { return /mph|mile/i.test(JSON.stringify(v)); } catch (e) { return false; }
}

function emit() {
    for (let i = 0; i < listeners.length; i++) {
        try { listeners[i](snapshot()); } catch (e) { /* ignore */ }
    }
}

function updateCam(v) {
    state.cam.raw = v;
    state.cam.limit = pickLimit(v);
    if (state.cam.limit !== null && isMph(v)) state.cam.limit = Math.round(state.cam.limit * 1.609344);
    state.cam.at = Date.now();
    emit();
}

function updateMap(v) {
    state.map.raw = v;
    let l = pickLimit(v);
    if (l !== null && (state.map.unit === 'mph' || isMph(v))) l = Math.round(l * 1.609344);
    state.map.limit = l;
    state.map.at = Date.now();
    emit();
}

function updateMapUnit(v) {
    state.map.unit = isMph(v) ? 'mph' : 'kmh';
    emit();
}

function updateLight(v) {
    state.light.raw = v;
    state.light.at = Date.now();
    emit();
}

/** The limit to use (km/h) and where it came from, or null. */
function current(now) {
    const t = typeof now === 'number' ? now : Date.now();
    if (state.cam.limit !== null && t - state.cam.at < STALE_MS) return { limit: state.cam.limit, src: 'cam' };
    if (state.map.limit !== null && t - state.map.at < STALE_MS) return { limit: state.map.limit, src: 'map' };
    return null;
}

/**
 * 'ok' | 'over' | 'red' for a true speed against the limit: over when above it, red when above it by
 * more than 5 km/h, or 5 % from 100 km/h up (the French radar tolerance: 30 -> red from 36, 130 -> 137).
 */
function level(speedKmh, now) {
    const c = current(now);
    const v = num(speedKmh);
    if (!c || v === null) return 'ok';
    const spd = Math.round(v);
    const margin = Math.max(5, c.limit * 0.05);
    if (spd > c.limit + margin) return 'red';
    if (spd > c.limit) return 'over';
    return 'ok';
}

function snapshot() {
    return { cam: state.cam, map: state.map, light: state.light, probe: state.probe, current: current() };
}

function updateProbe(name, v) {
    state.probe[name] = v;
    // a usable limit in a probe counts as a map-type fallback
    const l = pickLimit(v);
    if (l !== null && state.map.limit === null) { state.map.limit = l; state.map.at = Date.now(); state.map.raw = v; }
    emit();
}

function setSub(src, res) { subs[src] = res || null; emit(); }

/** 'cam+ map? light-' : + provider answers, ? subscribed but no answer yet, - failed / not on this car */
function subStatus() {
    return ['cam', 'map', 'light', 'fas', 'adas'].map((k) => {
        const r = subs[k];
        if (r === undefined) return k + '.';
        if (!r || r.error) return k + '-';
        return k + (r.available ? '+' : '?');
    }).join(' ');
}

function onChange(fn) { if (typeof fn === 'function') listeners.push(fn); }

module.exports = { updateProbe, setSub, subStatus, updateCam, updateMap, updateMapUnit, updateLight, current, level, snapshot, onChange, pickLimit };
