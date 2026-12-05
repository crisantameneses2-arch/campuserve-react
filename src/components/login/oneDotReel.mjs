// Adapted from the supplied One Dot v6 reel. Each frame uses only its timestamp and local measurements.
export const ONE_DOT_DURATION_SECONDS = 5;
export async function createOneDotReel(svg, idPrefix) {
    const H = 1080, CX = 960, CY = 540;
    const hx = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
    const BLUE = hx('#2E6BFF'), SKY = hx('#8FB4FF'), PALE = hx('#EAF1FF'), GREEN = hx('#21C47A'), YELLOW = hx('#FFC531'), INK = hx('#0A1A3A'), MUTE = hx('#62739A'), TRACK = hx('#C8D6F2');
    const ICOL = [BLUE, YELLOW, GREEN, SKY];
    const toS = c => `rgb(${c.map(v => Math.round(v)).join(',')})`;
    const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
    const lerp = (a, b, k) => a + (b - a) * k;
    const mixc = (a, b, k) => a.map((v, i) => lerp(v, b[i], k));
    const seg = (t, a, b) => clamp((t - a) / (b - a));
    const N10 = 1 - Math.pow(2, -10);
    const eo = x => x <= 0 ? 0 : x >= 1 ? 1 : (1 - Math.pow(2, -10 * x)) / N10;
    const ei = x => x <= 0 ? 0 : x >= 1 ? 1 : (Math.pow(2, 10 * x - 10) - Math.pow(2, -10)) / N10;
    const eio = x => x <= 0 ? 0 : x >= 1 ? 1 : x < .5 ? ei(2 * x) / 2 : .5 + eo(2 * x - 1) / 2;
    // critically damped spring: no overshoot, no bounce
    const sp = (t, t0, w = 30) => { const x = t - t0; if (x <= 0)
        return 0; return 1 - (1 + w * x) * Math.exp(-w * x); };
    const f1 = v => v.toFixed(1);
    // ---------- geometry ----------
    const NP = 160;
    function resample(P, N) {
        const L = [0];
        for (let i = 1; i <= P.length; i++) {
            const a = P[i - 1], b = P[i % P.length];
            L.push(L[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
        }
        const T = L[L.length - 1], out = [];
        let j = 0;
        for (let k = 0; k < N; k++) {
            const d = k / N * T;
            while (j < P.length - 1 && L[j + 1] < d)
                j++;
            const a = P[j], b = P[(j + 1) % P.length], f = (d - L[j]) / ((L[j + 1] - L[j]) || 1);
            out.push([lerp(a[0], b[0], f), lerp(a[1], b[1], f)]);
        }
        return out;
    }
    function rrPts(w, h, r) {
        r = Math.min(r, w / 2, h / 2);
        const P = [], n = 24, a = (cx, cy, a0) => { for (let i = 0; i <= n; i++) {
            const q = a0 + Math.PI / 2 * i / n;
            P.push([cx + r * Math.cos(q), cy + r * Math.sin(q)]);
        } };
        P.push([-w / 2 + r, -h / 2]);
        a(w / 2 - r, -h / 2 + r, -Math.PI / 2);
        a(w / 2 - r, h / 2 - r, 0);
        a(-w / 2 + r, h / 2 - r, Math.PI / 2);
        a(-w / 2 + r, -h / 2 + r, Math.PI);
        return resample(P, NP);
    }
    function circPts(r) { const P = []; for (let k = 0; k < NP; k++) {
        const a = -Math.PI * 0.75 + 2 * Math.PI * k / NP;
        P.push([r * Math.cos(a), r * Math.sin(a)]);
    } return P; }
    // Hang tag, tilted so it reads as a tag rather than a house or bookmark.
    const TAG_A = 0.22;
    const rotTag = p => [p[0] * Math.cos(TAG_A) - p[1] * Math.sin(TAG_A), p[0] * Math.sin(TAG_A) + p[1] * Math.cos(TAG_A)];
    // Claim stub: a ticket with half-round notches on both sides.
    function ticketPts(w, h, r, nr) {
        const P = [], hw = w / 2, hh = h / 2;
        const a = (cx, cy, rad, a0, a1, n = 16) => { for (let k = 0; k <= n; k++) {
            const q = lerp(a0, a1, k / n);
            P.push([cx + rad * Math.cos(q), cy + rad * Math.sin(q)]);
        } };
        P.push([-hw + r, -hh]);
        a(hw - r, -hh + r, r, -Math.PI / 2, 0);
        a(hw, 0, nr, -Math.PI / 2, -Math.PI * 1.5);
        a(hw - r, hh - r, r, 0, Math.PI / 2);
        a(-hw + r, hh - r, r, Math.PI / 2, Math.PI);
        a(-hw, 0, nr, Math.PI / 2, -Math.PI / 2);
        a(-hw + r, -hh + r, r, Math.PI, Math.PI * 1.5);
        return resample(P, NP);
    }
    const ICONS = [
        rrPts(190, 236, 26), // request clipboard
        resample([[-34, -118], [34, -118], [86, -66], [86, 112], [-86, 112], [-86, -66]].map(rotTag), NP), // reserve tag
        rrPts(220, 220, 64), // track route tile
        ticketPts(236, 150, 18, 22) // claim stub
    ];
    // Where each icon lands when the four of them piece together into the card
    // (in the order they arrive around the ring), and the tile each becomes.
    const QUAD = [[240, -135], [-240, -135], [-240, 135], [240, 135]];
    const QUADPTS = rrPts(472, 262, 26);
    const lerpPts = (A, B, k) => A.map((p, i) => [lerp(p[0], B[i][0], k), lerp(p[1], B[i][1], k)]);
    const pathOf = P => 'M' + P.map(p => f1(p[0]) + ' ' + f1(p[1])).join('L') + 'Z';
    const lineOf = P => 'M' + P.map(p => f1(p[0]) + ' ' + f1(p[1])).join('L');
    function trim(P, f) {
        if (f <= 0.03)
            return null;
        let L = 0;
        const ls = [];
        for (let i = 1; i < P.length; i++) {
            const d = Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
            ls.push(d);
            L += d;
        }
        let rem = L * clamp(f);
        const out = [P[0]];
        for (let i = 1; i < P.length; i++) {
            if (rem >= ls[i - 1]) {
                out.push(P[i]);
                rem -= ls[i - 1];
            }
            else {
                const k = rem / ls[i - 1];
                out.push([lerp(P[i - 1][0], P[i][0], k), lerp(P[i - 1][1], P[i][1], k)]);
                break;
            }
        }
        return out;
    }
    const arc = (cx, cy, r, a0, a1, n = 24) => { const P = []; for (let i = 0; i <= n; i++) {
        const a = lerp(a0, a1, i / n);
        P.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    } return P; };
    // ---------- camera: one locked orthographic-feeling perspective, only the floor tilts ----------
    const F = 1700, TAU = 1.08, OYF = 120;
    let OY = 0;
    const proj = p => { const s = F / (F + p[2]); return [CX + p[0] * s, CY + p[1] * s, s]; };
    const plane = (x, y, tau) => [x, y * Math.cos(tau) + OY, -y * Math.sin(tau)];
    function iconPoint(u, v, w, st) {
        let x = u * st.sc, y = (v - 115) * st.sc, z = w * st.sc;
        const cp = Math.cos(st.psi), sn = Math.sin(st.psi);
        const x1 = x * cp + z * sn, z1 = -x * sn + z * cp;
        const cs = Math.cos(st.sig), ss = Math.sin(st.sig);
        const y2 = y * cs + z1 * ss, z2 = -y * ss + z1 * cs;
        const pv = plane(st.ax, st.ay + 115 * st.sc, st.tau);
        return proj([pv[0] + x1, pv[1] + y2, pv[2] + z2]);
    }
    // ---------- measurements ----------
    const M = {};
    const cv = document.createElement('canvas').getContext('2d');
    const mw = (s, font) => { cv.font = font; return cv.measureText(s).width; };
    await Promise.all(['220px OneDotHeavy', '52px OneDotBody', '30px OneDotBold'].map(f => document.fonts.load(f)));
    if (!cv)
        throw new Error('Canvas text measurement is unavailable');
    const FS = 220;
    M.FS = FS;
    cv.font = FS + 'px OneDotHeavy';
    M.capH = cv.measureText('H').actualBoundingBoxAscent;
    const str = 'ONE TAP.', fnt = FS + 'px OneDotHeavy';
    const tot = mw(str, fnt);
    const x0 = CX - tot / 2;
    M.L = str.split('').map((c, i) => { const a = mw(str.slice(0, i), fnt), w = mw(c, fnt); return { c, cx: x0 + a + w / 2, w }; });
    M.textW = tot;
    M.sw = M.capH * 0.27;
    M.rO = M.capH / 2 - M.sw / 2 + 4;
    M.pr = M.capH * 0.14;
    let wf = 200;
    wf = wf * 1280 / mw('CampuServe', wf + 'px OneDotHeavy');
    M.wf = wf;
    M.wC = mw('Campu', wf + 'px OneDotHeavy');
    M.wS = mw('Serve', wf + 'px OneDotHeavy');
    cv.font = wf + 'px OneDotHeavy';
    M.wCap = cv.measureText('C').actualBoundingBoxAscent;
    M.dotR = M.wCap * 0.15;
    const tot2 = M.wC + M.wS + 22 + 2 * M.dotR;
    M.wl = CX - tot2 / 2;
    M.WB = CY - 50 + M.wCap / 2;
    M.dotFX = M.wl + M.wC + M.wS + 22 + M.dotR;
    M.dotFY = M.WB - M.dotR;
    M.t1 = mw('Your Campus.', '58px OneDotBody');
    M.t2 = mw('One Platform.', '58px OneDotBody');
    M.tl = CX - (M.t1 + 24 + M.t2) / 2;
    M.cap60 = M.capH * 60 / 220;
    M.c1 = mw('PE Uniform · M', '22px OneDotBody');
    M.c2 = mw('ID Lace', '22px OneDotBody');
    M.rs = mw('Reserved', '20px OneDotBold');
    M.pd = mw('Pending', '20px OneDotBold');
    // ---------- helpers ----------
    let FID = 0;
    function blur(defs, sx, sy) {
        sx = Math.min(40, sx);
        sy = Math.min(40, sy);
        if (sx < 0.4 && sy < 0.4)
            return '';
        const id = 'blur-' + (FID++);
        defs.push(`<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${f1(sx)} ${f1(sy)}"/></filter>`);
        return ` filter="url(#${id})"`;
    }
    const DT = 1 / 240, KB = 1 / 320; // blur per px/s
    // ---------- state functions (pure in t) ----------
    const BASE = [Math.PI, Math.PI / 2, 0, -Math.PI / 2];
    const WP = t => t < 3 ? t : t < 4 ? 2.9999 : t - 1;
    const PUSH = t => lerp(1, 1.15, eio(seg(t, 2.7, 4.0)));
    const NODEX = [-330, -110, 110, 330], NODEY = 30;
    const GREENT = [2.75, 3.0, 3.25, 3.5];
    function progAt(t) { return (eo(seg(t, GREENT[0], GREENT[1])) + eo(seg(t, GREENT[1], GREENT[2])) + eo(seg(t, GREENT[2], GREENT[3]))) / 3; }
    const waitAt = t => Math.ceil(12 * (1 - seg(t, 2.72, 3.5)) - 1e-6);
    function iconState(i, t) {
        const st = { vis: t >= 1.0 && WP(t) < 3.15, morph: 0, ax: 0, ay: 0, sc: 1, tau: 0, sig: 0, psi: 0, depth: 0 };
        const s3 = sp(t, 1.0, 26);
        st.ay = lerp(0, (i - 1.5) * 140, s3);
        st.pw = lerp(M.textW, 560, s3);
        st.ph = lerp(14, 108, s3);
        st.col = mixc(PALE, BLUE, eo(seg(t, 1.0, 1.14)));
        st.tsy = sp(t, 1.1, 30);
        st.tsx = 1 - ei(seg(t, 1.42, 1.54));
        const m = eo(seg(t, 1.5, 1.82));
        st.morph = m;
        const s4 = sp(t, 1.5, 24);
        st.ax = lerp(0, (i - 1.5) * 360, s4);
        st.ay = lerp(st.ay, 0, s4);
        st.col = mixc(st.col, ICOL[i], m);
        st.det = eo(seg(t, 1.7, 1.96));
        const T5 = sp(t, 2.0, 20), c = sp(t, 2.5, 22), stand = sp(t, 2.08, 22);
        const th = BASE[i] + 1.7 * eio(seg(t, 2.0, 2.8));
        st.ax = lerp(st.ax, 400 * Math.cos(th), T5);
        st.ay = lerp(st.ay, 400 * Math.sin(th), T5);
        const tau = TAU * T5 * (1 - c);
        st.tau = tau;
        st.sig = tau * (1 - stand);
        st.depth = 72 * stand * (1 - c);
        st.psi = 0.75 * Math.cos(th) * stand * (1 - c);
        // They shrink as they spin around the ring...
        st.sc = lerp(1, 0.42, eio(seg(t, 2.0, 2.6)));
        // ...then each flies to a quarter of the card and spreads into it.
        st.card = c;
        st.ax = lerp(st.ax, QUAD[i][0], c);
        st.ay = lerp(st.ay, QUAD[i][1], c);
        st.det *= 1 - eo(seg(t, 2.5, 2.62));
        st.col = mixc(st.col, PALE, eo(seg(t, 2.5, 2.7)));
        st.alpha = 1 - seg(t, 2.66, 2.8);
        st.z = plane(st.ax, st.ay, st.tau)[2];
        return st;
    }
    function bandX(t) { return lerp(-80, 2600, eio(seg(t, 3.12, 3.44))); }
    function bandH(t) { return lerp(18, 360, sp(t, 3.11, 34)); }
    function dotState(t) {
        const r0 = 16;
        if (t < 1.0) {
            let r = r0 - 6 * eo(seg(t, 0, 0.05)) + 6 * sp(t, 0.05, 40);
            const k = sp(t, 0.62, 34);
            const P = M.L[7];
            const x = lerp(CX, P.cx, k), y = lerp(CY, CY + M.capH / 2 - M.pr, k);
            r = lerp(r, M.pr, k);
            return { x, y, r, ry: r, show: true };
        }
        if (t < 2.0)
            return { show: false };
        if (t < 4.0) {
            const T5 = sp(t, 2.0, 20), c = sp(t, 2.5, 22), tau = TAU * T5 * (1 - c);
            const fp = proj(plane(0, 0, tau));
            const r = lerp(r0 * sp(t, 2.0, 30), 15, c);
            const pu = PUSH(t), kx = CX + (NODEX[0] + 660 * progAt(t)) * pu, ky = CY + NODEY * pu;
            return { x: lerp(fp[0], kx, c), y: lerp(fp[1], ky, c), r: r * lerp(fp[2], 1, c), ry: r * lerp(fp[2] * Math.cos(tau), 1, c), show: true };
        }
        const pu = PUSH(t);
        t = WP(t);
        let y = lerp(CY + NODEY * pu, M.dotFY, eo(seg(t, 3.0, 3.14)));
        const kx = CX + NODEX[3] * pu, hb = bandH(t), edge = bandX(t) + 120 * (CY - y) / 360 * (hb / 360);
        let x = Math.max(kx, Math.min(edge - M.dotR - 10, M.dotFX));
        let r = lerp(15, M.dotR, sp(t, 3.1, 30));
        const e = ei(seg(t, 3.76, 4.0));
        x = lerp(x, CX, e);
        y = lerp(y, CY, e);
        r = lerp(r, r0, e);
        return { x, y, r, ry: r, show: true };
    }
    function titleScale(t) { return (1 - ei(seg(t, 3.76, 4.0))) * lerp(1.0, 1.02, seg(t, 3.3, 3.76)) * lerp(1.06, 1, sp(t, 3.12, 24)); }
    // ---------- draw ----------
    function drawFrame(t) {
        t = clamp(t, 0, ONE_DOT_DURATION_SECONDS);
        const tR = t;
        FID = 0;
        const defs = [], o = [];
        OY = OYF * sp(t, 2.0, 20) * (1 - sp(t, 2.5, 22));
        const D = dotState(t);
        // ===== A: tap ripple -> ONE TAP. =====
        if (t < 1.0) {
            const sq = lerp(1, 14 / M.capH, ei(seg(t, 0.86, 1.0)));
            const sqv = Math.abs(sq - lerp(1, 14 / M.capH, ei(seg(t - DT, 0.86, 1.0)))) / DT * M.capH;
            o.push(`<g transform="translate(0 ${CY}) scale(1 ${sq.toFixed(4)}) translate(0 ${-CY})"${blur(defs, 0, sqv * KB * 0.5)}>`);
            if (t > 0.02) {
                const ex = eo(seg(t, 0.02, 0.36)), kC = sp(t, 0.3, 24);
                const r = lerp(lerp(16, 520, ex), M.rO, kC), cx = lerp(CX, M.L[0].cx, kC), sw = lerp(lerp(12, 5, ex), M.sw, kC);
                o.push(`<circle cx="${f1(cx)}" cy="${CY}" r="${f1(r)}" fill="none" stroke="${toS(PALE)}" stroke-width="${f1(sw)}"/>`);
            }
            [[1, 0.5, 'O'], [2, 0.5, 'O'], [4, 0.75, 'C'], [5, 0.75, 'C'], [6, 0.75, 'C']].forEach(([i, t0, from]) => {
                const L = M.L[i], x0 = from === 'O' ? M.L[0].cx : CX;
                const fx = tt => lerp(x0, L.cx, sp(tt, t0 + (i % 3) * 0.02, 28));
                const k = sp(t, t0 + (i % 3) * 0.02, 28);
                if (k < 0.002)
                    return;
                const v = Math.abs(fx(t) - fx(t - DT)) / DT;
                o.push(`<g transform="translate(${f1(fx(t))} ${CY}) scale(${k.toFixed(3)} 1)"${blur(defs, v * KB, 0)}><text x="0" y="${f1(M.capH / 2)}" text-anchor="middle" font-family="OneDotHeavy" font-size="${M.FS}" fill="${toS(PALE)}">${L.c}</text></g>`);
            });
            if (D.show)
                o.push(`<circle cx="${f1(D.x)}" cy="${f1(D.y)}" r="${f1(D.r)}" fill="${toS(PALE)}"/>`);
            o.push('</g>');
        }
        // ===== collapse group (card -> bar) =====
        const q = eo(seg(WP(t), 3.0, 3.14)), pu = PUSH(t);
        const gT = `translate(960 540) scale(${(lerp(1, 2.1, q) * pu).toFixed(4)} ${(lerp(1, 18 / 540, q) * pu).toFixed(4)}) translate(-960 -540)`;
        const qv = Math.abs(q - eo(seg(WP(t - DT), 3.0, 3.14))) / DT;
        // ===== C: floor ring -> card =====
        if (t >= 2.0 && WP(t) < 3.15) {
            const T5 = sp(t, 2.0, 20), c = sp(t, 2.5, 22), tau = TAU * T5 * (1 - c);
            const ring = circPts(400 * eo(seg(t, 2.0, 2.35))), card = rrPts(960, 540, 44);
            const P = lerpPts(ring, card, c);
            const scr = P.map(p => proj(plane(p[0], p[1], tau)));
            // The fill starts once the four icon tiles have pieced the card together.
            const fk = eo(seg(t, 2.6, 2.7));
            const fill = P.map(p => proj(plane(p[0] * fk, p[1] * fk, tau)));
            o.push(`<g transform="${gT}"${blur(defs, qv * 300 * KB, qv * 260 * KB)}>`);
            o.push(`<path d="${pathOf(scr)}" fill="none" stroke="${toS(c > 0.5 ? PALE : SKY)}" stroke-width="${f1(lerp(5, 6, c))}"/>`);
            if (fk > 0) {
                o.push(`<path d="${pathOf(fill)}" fill="${toS(PALE)}"/>`);
                defs.push(`<clipPath id="cc"><path d="${pathOf(fill)}"/></clipPath>`);
                o.push(`<g clip-path="url(#cc)">`);
                const a = sp(t, 2.6, 30), dx = -40 * (1 - a);
                const L0 = CX - 420, R0 = CX + 420;
                o.push(`<text x="${f1(L0 + dx)}" y="${CY - 168}" font-family="OneDotHeavy" font-size="46" fill="${toS(INK)}">REQ-047</text>`);
                o.push(`<text x="${f1(L0 + dx)}" y="${CY - 126}" font-family="OneDotBody" font-size="24" fill="${toS(MUTE)}">Transcript of Records × 3 · Registrar</text>`);
                o.push(`<text x="${f1(R0 - dx)}" y="${CY - 200}" text-anchor="end" font-family="OneDotBold" font-size="17" letter-spacing="3.5" fill="${toS(MUTE)}">EST. WAIT</text>`);
                const wv = waitAt(t), wPop = 1 + 0.14 * (sp(t, 3.47, 40) - sp(t, 3.56, 40));
                o.push(`<g transform="translate(${f1(R0 - 62 - dx)} ${CY - 108}) scale(${wPop.toFixed(3)})"><text x="0" y="0" text-anchor="end" font-family="OneDotHeavy" font-size="118" fill="${toS(wv === 0 ? GREEN : BLUE)}">${wv}</text></g>`);
                o.push(`<text x="${f1(R0 - dx)}" y="${CY - 110}" text-anchor="end" font-family="OneDotBody" font-size="30" fill="${toS(MUTE)}">min</text>`);
                o.push(`<rect x="${L0}" y="${CY - 78}" width="${f1(840 * eo(seg(t, 2.6, 2.72)))}" height="2" fill="${toS(TRACK)}"/>`);
                const pr = progAt(t), n0 = CX + NODEX[0], span = NODEX[3] - NODEX[0];
                o.push(`<rect x="${n0}" y="${CY + NODEY - 4}" width="${f1(span * eo(seg(t, 2.58, 2.7)))}" height="8" rx="4" fill="${toS(TRACK)}"/>`);
                if (pr > 0)
                    o.push(`<rect x="${n0}" y="${CY + NODEY - 4}" width="${f1(span * pr)}" height="8" rx="4" fill="${toS(GREEN)}"/>`);
                ['Submitted', 'Processing', 'Ready for pickup', 'Picked up'].forEach((lb, i) => {
                    const on = t >= GREENT[i], k = sp(t, 2.62 + i * 0.02, 30);
                    o.push(`<text x="${CX + NODEX[i]}" y="${f1(CY + NODEY + 74 + 24 * (1 - k))}" text-anchor="middle" font-family="${on ? 'OneDotBold' : 'OneDotBody'}" font-size="24" fill="${toS(on ? INK : MUTE)}">${lb}</text>`);
                });
                const cy = CY + 178, res = t >= GREENT[1];
                [[M.c1, 'PE Uniform · M', 0], [M.c2, 'ID Lace', 1]].forEach(([w, lb, j]) => {
                    const st = (res ? M.rs : M.pd), cw = 24 + 14 + w + 22 + st + 24;
                    const x = L0 + (j ? M.c1 + 24 + 14 + 22 + M.rs + 24 + 16 : 0) + dx * (1 + j);
                    o.push(`<rect x="${f1(x)}" y="${cy - 24}" width="${f1(cw)}" height="48" rx="24" fill="#DCE6FA"/>`);
                    o.push(`<circle cx="${f1(x + 29)}" cy="${cy}" r="7" fill="${toS(YELLOW)}"/>`);
                    o.push(`<text x="${f1(x + 46)}" y="${cy + 8}" font-family="OneDotBody" font-size="22" fill="${toS(INK)}">${lb}</text>`);
                    o.push(`<text x="${f1(x + 46 + w + 22)}" y="${cy + 7}" font-family="OneDotBold" font-size="20" fill="${res ? toS(GREEN) : '#B07F00'}">${res ? 'Reserved' : 'Pending'}</text>`);
                });
                o.push('</g>');
            }
            o.push('</g>');
        }
        // dot (behind icons and band)
        if (t >= 2.0 && D.show) {
            o.push(`<ellipse cx="${f1(D.x)}" cy="${f1(D.y)}" rx="${f1(D.r)}" ry="${f1(D.ry)}" fill="${toS(t >= 2.5 && WP(t) < 3.12 ? INK : PALE)}"/>`);
        }
        // ===== B: pills -> icons -> 3D orbit -> UI dock =====
        if (t >= 1.0 && t < 2.8) {
            const sts = [0, 1, 2, 3].map(i => [i, iconState(i, t)]).sort((a, b) => b[1].z - a[1].z);
            o.push(`<g transform="${gT}">`);
            sts.forEach(([i, st]) => {
                if (st.alpha <= 0)
                    return;
                const prev = iconState(i, t - DT);
                const p0 = iconPoint(0, 0, 0, st), p1 = iconPoint(0, 0, 0, prev);
                const bx = Math.abs(p0[0] - p1[0]) / DT * KB, by = Math.abs(p0[1] - p1[1]) / DT * KB;
                const fl = blur(defs, bx + qv * 300 * KB, by + qv * 260 * KB);
                o.push(`<g${fl}${st.alpha < 1 ? ` opacity="${st.alpha.toFixed(3)}"` : ''}>`);
                const iconShp = lerpPts(rrPts(st.pw, st.ph, st.ph / 2), ICONS[i], st.morph);
                const shp = st.card > 0.001 ? lerpPts(iconShp, QUADPTS.map(p => [p[0] / st.sc, p[1] / st.sc]), st.card) : iconShp;
                const Pt = (u, v, w) => iconPoint(u, v, w, st);
                const dotAt = (u, v, r, col) => {
                    const c0 = Pt(u, v, 0), rx = r * st.sc * c0[2];
                    o.push(`<ellipse cx="${f1(c0[0])}" cy="${f1(c0[1])}" rx="${f1(rx)}" ry="${f1(rx * Math.cos(st.sig))}" fill="${toS(col)}"/>`);
                };
                if (st.depth > 1) {
                    const n = 9;
                    for (let L = n; L >= 1; L--) {
                        const w = st.depth * L / n;
                        o.push(`<path d="${pathOf(shp.map(p => Pt(p[0], p[1], w)))}" fill="${toS(mixc(st.col, INK, 0.55 - 0.15 * L / n))}"/>`);
                    }
                }
                const sw = k => f1(k * st.sc * p0[2]);
                const stroke = (P, col, w, extra = '') => o.push(`<path d="${lineOf(P.map(p => Pt(p[0], p[1], 0)))}" fill="none" stroke="${toS(col)}" stroke-width="${sw(w)}" stroke-linecap="round"${extra}/>`);
                if (i === 1 && st.det > 0) { // tag string (behind body)
                    // loops up and away from the punched hole at (0, -72)
                    const sp0 = trim(arc(-60, -72, 60, 0, -Math.PI * 0.85).map(rotTag), st.det);
                    if (sp0)
                        stroke(sp0, INK, 8);
                }
                o.push(`<path d="${pathOf(shp.map(p => Pt(p[0], p[1], 0)))}" fill="${toS(st.col)}"/>`);
                if (st.det > 0) {
                    const k = st.det;
                    if (i === 0) { // clipboard: clip on top, checklist rows
                        const clip = [[-42, -132], [42, -132], [42, -98], [-42, -98]].map(p => [lerp(0, p[0], k), lerp(-115, p[1], k)]);
                        o.push(`<path d="${pathOf(clip.map(p => Pt(p[0], p[1], 0)))}" fill="${toS(INK)}"/>`);
                        [-40, 4, 48].forEach((y, j) => {
                            dotAt(-54, y, 10 * k, PALE);
                            const tp = trim([[-26, y], [j === 2 ? 22 : 56, y]], k * 1.6 - j * 0.3);
                            if (tp)
                                stroke(tp, PALE, 15);
                        });
                    }
                    else if (i === 1) { // tag: punched hole, two label lines
                        const h = rotTag([0, -72]);
                        dotAt(h[0], h[1], 15 * k, INK);
                        [[[-50, 8], [50, 8]], [[-50, 46], [18, 46]]].forEach((ln, j) => {
                            const tp = trim(ln.map(rotTag), k * 1.6 - j * 0.3);
                            if (tp)
                                stroke(tp, INK, 14);
                        });
                    }
                    else if (i === 2) { // route tile: a path with a start and a finish
                        const tp = trim([[-62, 52], [-18, 8], [18, 34], [62, -46]], k);
                        if (tp)
                            stroke(tp, PALE, 17, ' stroke-linejoin="round"');
                        dotAt(-62, 52, 15 * k, INK);
                        dotAt(62, -46, 19 * k, PALE);
                    }
                    else { // claim stub: perforation and a numbered side
                        for (let d = 0; d < 5; d++) {
                            const y0 = -58 + d * 26, tp = trim([[48, y0], [48, y0 + 12]], k * 1.4 - d * 0.08);
                            if (tp)
                                stroke(tp, BLUE, 7);
                        }
                        [[[-82, -20], [18, -20]], [[-82, 18], [-12, 18]]].forEach((ln, j) => {
                            const tp = trim(ln, k * 1.6 - j * 0.3);
                            if (tp)
                                stroke(tp, INK, 14);
                        });
                        dotAt(74, 0, 13 * k, BLUE);
                    }
                }
                if (t < 1.56 && st.tsy > 0.002 && st.tsx > 0.002) {
                    const words = ['REQUEST', 'RESERVE', 'TRACK', 'CLAIM'];
                    o.push(`<g transform="translate(${f1(p0[0])} ${f1(p0[1])}) scale(${st.tsx.toFixed(3)} ${st.tsy.toFixed(3)})"><text x="0" y="${f1(M.cap60 / 2)}" text-anchor="middle" font-family="OneDotHeavy" font-size="60" letter-spacing="6" fill="${toS(PALE)}">${words[i]}</text></g>`);
                }
                o.push('</g>');
            });
            o.push('</g>');
        }
        // ===== progress nodes on the card (over the travelling dot) =====
        if (t >= 2.6 && WP(t) < 3.15) {
            o.push(`<g transform="${gT}">`);
            NODEX.forEach((nx, i) => {
                const g = GREENT[i], on = eo(seg(t, g - 0.03, g + 0.06));
                const k = sp(t, 2.62 + i * 0.03, 30) * (1 + 0.22 * (sp(t, g - 0.03, 40) - sp(t, g + 0.05, 40)));
                if (k < 0.01)
                    return;
                const cx = CX + nx, cy = CY + NODEY, s = 0.25 * k;
                o.push(`<circle cx="${f1(cx)}" cy="${cy}" r="${f1(115 * s)}" fill="${toS(mixc(TRACK, GREEN, on))}"/>`);
                const tp = trim([[-52, 2], [-14, 40], [56, -38]], on);
                if (tp)
                    o.push(`<path d="${lineOf(tp.map(p => [cx + p[0] * s, cy + p[1] * s]))}" fill="none" stroke="${toS(INK)}" stroke-width="${f1(26 * s)}" stroke-linecap="round" stroke-linejoin="round"/>`);
            });
            o.push('</g>');
        }
        // ===== D: band wipe -> CampuServe -> tagline -> back to dot =====
        if (t >= 4.1) {
            const t = WP(tR);
            const xL = bandX(t), hb = bandH(t), sl = 120 * (hb / 360), top = CY - hb / 2, bot = CY + hb / 2;
            const ex = y => xL + sl * (CY - y) / hb;
            const ts = titleScale(t), tsv = Math.abs(ts - titleScale(t - DT)) / DT;
            const gW = `translate(${CX} ${CY}) scale(${ts.toFixed(4)}) translate(${-CX} ${-CY})`;
            defs.push(`<clipPath id="wc"><path d="M-4000 -4000L${f1(ex(-4000))} -4000L${f1(ex(H + 4000))} ${H + 4000}L-4000 ${H + 4000}Z"/></clipPath>`);
            defs.push(`<clipPath id="wt"><text x="${f1(M.wl)}" y="${f1(M.WB)}" font-family="OneDotHeavy" font-size="${f1(M.wf)}">Campu</text><text x="${f1(M.wl + M.wC)}" y="${f1(M.WB)}" font-family="OneDotHeavy" font-size="${f1(M.wf)}">Serve</text></clipPath>`);
            o.push(`<g transform="${gW}"${blur(defs, tsv * 500 * KB, tsv * 200 * KB)}><g clip-path="url(#wc)">`);
            o.push(`<text x="${f1(M.wl)}" y="${f1(M.WB)}" font-family="OneDotHeavy" font-size="${f1(M.wf)}" fill="#D6E4FF">Campu</text>`);
            o.push(`<text x="${f1(M.wl + M.wC)}" y="${f1(M.WB)}" font-family="OneDotHeavy" font-size="${f1(M.wf)}" fill="${toS(BLUE)}">Serve</text>`);
            o.push('</g>');
            const sk = eio(seg(t, 3.4, 3.58));
            if (sk > 0 && sk < 1) {
                const x0 = lerp(M.wl - 260, M.wl + M.wC + M.wS + 200, sk), yt = M.WB - M.wCap - 20, yb = M.WB + 20;
                o.push(`<path clip-path="url(#wt)" d="M${f1(x0)} ${f1(yt)}L${f1(x0 + 70)} ${f1(yt)}L${f1(x0 + 10)} ${f1(yb)}L${f1(x0 - 60)} ${f1(yb)}Z" fill="#FFFFFF"/>`);
            }
            // tagline
            const TY = CY + 150;
            [[M.tl, 'Your Campus', YELLOW, 3.5], [M.tl + M.t1 + 24, 'One Platform', GREEN, 3.625]].forEach(([x, s, pc, t0], j) => {
                const k = sp(t, t0, 30);
                if (k <= 0)
                    return;
                const id = 'tg' + j;
                defs.push(`<clipPath id="${id}"><rect x="${f1(x - 10)}" y="${TY - 60}" width="${f1((j ? M.t2 : M.t1) + 30)}" height="80"/></clipPath>`);
                o.push(`<g clip-path="url(#${id})"><text x="${f1(x)}" y="${f1(TY + 64 * (1 - k))}" font-family="OneDotBody" font-size="58" fill="${toS(SKY)}">${s}<tspan fill="${toS(pc)}">.</tspan></text></g>`);
            });
            o.push('</g>');
            // dot again (on top of title, under band)
            if (D.show)
                o.push(`<circle cx="${f1(D.x)}" cy="${f1(D.y)}" r="${f1(D.r)}" fill="${toS(PALE)}"/>`);
            if (xL < 2000) {
                const v = Math.abs(xL - bandX(t - DT)) / DT;
                o.push(`<path d="M${f1(ex(top))} ${f1(top)}L8000 ${f1(top)}L8000 ${f1(bot)}L${f1(ex(bot))} ${f1(bot)}Z" fill="${toS(PALE)}"${blur(defs, v * KB * 0.35, 0)}/>`);
            }
        }
        const frame = `<defs>${defs.join('')}</defs>` + o.join('');
        svg.innerHTML = frame.replace(/id="([^"]+)"|url\(#([^)]+)\)/g, (_, id, reference) =>
            id ? `id="${idPrefix}${id}"` : `url(#${idPrefix}${reference})`
        );
    }
    return drawFrame;
}
export function renderOneDotAudio() {
    const SR = 48000, LEN = ONE_DOT_DURATION_SECONDS, ctx = new OfflineAudioContext(2, SR * LEN, SR);
    const master = ctx.createGain();
    master.gain.value = 0.8;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.ratio.value = 4;
    master.connect(comp);
    comp.connect(ctx.destination);
    const nb = ctx.createBuffer(1, SR * LEN, SR);
    {
        const d = nb.getChannelData(0);
        let s = 12345;
        for (let i = 0; i < d.length; i++) {
            s = (s * 16807) % 2147483647;
            d[i] = s / 1073741823.5 - 1;
        }
    }
    const noise = (t0, dur, type, f, q, g, attack = 0.001) => {
        const s = ctx.createBufferSource();
        s.buffer = nb;
        const fl = ctx.createBiquadFilter();
        fl.type = type;
        fl.frequency.value = f;
        fl.Q.value = q;
        const a = ctx.createGain();
        a.gain.setValueAtTime(0, t0);
        a.gain.linearRampToValueAtTime(g, t0 + attack);
        a.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        s.connect(fl);
        fl.connect(a);
        a.connect(master);
        s.start(t0, t0 % 3);
        s.stop(t0 + dur + 0.05);
        return fl;
    };
    const tone = (t0, dur, type, f0, f1_, g, dest = master) => {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.setValueAtTime(f0, t0);
        o.frequency.exponentialRampToValueAtTime(f1_, t0 + dur * 0.6);
        const a = ctx.createGain();
        a.gain.setValueAtTime(0, t0);
        a.gain.linearRampToValueAtTime(g, t0 + 0.003);
        a.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        o.connect(a);
        a.connect(dest);
        o.start(t0);
        o.stop(t0 + dur + 0.05);
    };
    // kicks
    for (let b = 0; b < 10; b++) {
        const t0 = b * 0.5;
        tone(t0, 0.38, 'sine', 160, 44, 1.0);
        noise(t0, 0.02, 'highpass', 3000, 0.7, 0.25);
    }
    // eighth hats
    for (let b = 0; b < 10; b++) {
        noise(b * 0.5 + 0.25, 0.05, 'highpass', 8500, 0.7, 0.18);
    }
    // sixteenth ticks in the UI bar (data moment)
    [2.75, 3.0, 3.25, 3.5].forEach((t0, i) => { const f = [1318.5, 1568, 1760, 2093][i]; tone(t0, 0.16, 'square', f, f, 0.07); tone(t0, 0.3, 'triangle', f / 2, f / 2, 0.12); });
    for (let k = 1; k <= 12; k++) {
        const t0 = 2.72 + k * 0.78 / 12;
        noise(t0, 0.025, 'bandpass', 5200, 4, 0.22);
    }
    // scene-change hits: pitched blips stepping up the pentatonic + snap
    [0.5, 1.0, 1.5, 2.0, 2.5, 4.5].forEach((t0, i) => {
        const f = [587.3, 659.3, 784, 880, 987.8, 1174.7][i];
        tone(t0, 0.22, 'triangle', f, f, 0.22);
        tone(t0, 0.22, 'triangle', f * 1.5, f * 1.5, 0.08);
        noise(t0, 0.12, 'bandpass', 2200, 1.2, 0.35);
    });
    // tap at 0
    tone(0, 0.12, 'sine', 1320, 880, 0.18);
    // riser 3 -> 4
    {
        const s = ctx.createBufferSource();
        s.buffer = nb;
        const fl = ctx.createBiquadFilter();
        fl.type = 'bandpass';
        fl.Q.value = 3;
        fl.frequency.setValueAtTime(300, 3);
        fl.frequency.exponentialRampToValueAtTime(9000, 3.98);
        const a = ctx.createGain();
        a.gain.setValueAtTime(0.0001, 3);
        a.gain.exponentialRampToValueAtTime(0.55, 3.97);
        a.gain.linearRampToValueAtTime(0, 4);
        s.connect(fl);
        fl.connect(a);
        a.connect(master);
        s.start(3, 0.3);
        s.stop(4.01);
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(110, 3);
        o.frequency.exponentialRampToValueAtTime(880, 3.98);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(400, 3);
        lp.frequency.exponentialRampToValueAtTime(5000, 3.98);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, 3);
        g.gain.exponentialRampToValueAtTime(0.12, 3.97);
        g.gain.linearRampToValueAtTime(0, 4);
        o.connect(lp);
        lp.connect(g);
        g.connect(master);
        o.start(3);
        o.stop(4.01);
    }
    // the big hit at 4
    tone(4, 0.9, 'sine', 90, 38, 1.0);
    noise(4, 0.6, 'lowpass', 5000, 0.5, 0.6);
    [587.3, 739.99, 880, 1174.7].forEach(f => tone(4, 0.9, 'triangle', f, f, 0.1));
    // band whoosh 4.12-4.44
    {
        const fl = noise(4.12, 0.34, 'bandpass', 800, 2, 0.25, 0.15);
        fl.frequency.setValueAtTime(800, 4.12);
        fl.frequency.exponentialRampToValueAtTime(6000, 4.44);
    }
    // pull back into the dot 4.76-5
    {
        const s = ctx.createBufferSource();
        s.buffer = nb;
        const fl = ctx.createBiquadFilter();
        fl.type = 'bandpass';
        fl.Q.value = 4;
        fl.frequency.setValueAtTime(6000, 4.76);
        fl.frequency.exponentialRampToValueAtTime(500, 4.99);
        const a = ctx.createGain();
        a.gain.setValueAtTime(0.0001, 4.76);
        a.gain.exponentialRampToValueAtTime(0.3, 4.98);
        a.gain.linearRampToValueAtTime(0, 5);
        s.connect(fl);
        fl.connect(a);
        a.connect(master);
        s.start(4.76, 1.0);
        s.stop(5);
    }
    return ctx.startRendering();
}
