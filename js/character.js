/*
 * 层渊回廊 · 角色绘制模块（兜帽提灯旅人）
 * renderer.js 通过 MazeCharacter.drawExplorer(ctx, view, opts) 调用。
 */
(function (global) {
  'use strict';
  const TAU = Math.PI * 2;

  /* 角色配色（沿用兜帽提灯旅人的造型） */
  const CHAR = {
    outline: '#0a1423',
    hoodLight: '#fff6e2', hood: '#f4dfb3', hoodShade: '#c7a873',
    face: '#f3c8a2', faceShade: '#d69b78',
    scarf: '#ff795c', scarfLight: '#ffb39d', scarfShade: '#c94e3b',
    cloak: '#203754', cloakLight: '#365a7e', cloakShade: '#11243c',
    boot: '#0e1a2c', bootLight: '#2a3f59',
    gold: '#ffd068', goldShade: '#c58c30', goldLight: '#fff4c7'
  };

  function rr(ctx, x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function starPath(ctx, cx, cy, outer, inner, points, rotation) {
    const n = points || 4;
    const rot = rotation == null ? -Math.PI / 2 : rotation;
    ctx.beginPath();
    for (let i = 0; i < n * 2; i++) {
      const r = i % 2 === 0 ? outer : inner;
      const a = rot + (i * Math.PI) / n;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  function drawEye(ctx, x, y, rx, ry) {
    ctx.fillStyle = '#2b1b1b';
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.92)';
    ctx.beginPath();
    ctx.arc(x - rx * 0.3, y - ry * 0.42, Math.max(0.55, rx * 0.4), 0, TAU);
    ctx.fill();
  }

  function drawBoot(ctx, bx, by, w, h) {
    rr(ctx, bx - w / 2, by - h / 2, w, h, 3.8);
    ctx.fillStyle = CHAR.boot;
    ctx.fill();
    ctx.strokeStyle = CHAR.outline;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = CHAR.bootLight;
    rr(ctx, bx - w / 2 + 1.8, by - h / 2 + 1.6, w - 3.6, 2.3, 1.2);
    ctx.fill();
  }

  function drawScarfTail(ctx, o) {
    const view = o.view;
    const baseX = view === 'side' ? -9 : -5;
    const baseY = -30.5;
    const sway = Math.sin(o.time * 0.0065 + 0.6) * 3.2 + (o.moving ? Math.sin(o.time * 0.018) * 2.4 : 0);
    const dir = -1;
    const tipX = baseX + dir * 29;
    const tipY = baseY + 2 + sway;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(baseX, baseY - 5.4);
    ctx.bezierCurveTo(baseX + dir * 8, baseY - 8.5 + sway * 0.25, baseX + dir * 17, baseY - 1 + sway * 0.7, tipX, tipY - 4.4);
    ctx.quadraticCurveTo(tipX + dir * 3.5, tipY + 1.4, tipX - 1.5, tipY + 5.8);
    ctx.bezierCurveTo(baseX + dir * 17, baseY + 8.5 + sway * 0.6, baseX + dir * 8, baseY + 4.2 + sway * 0.4, baseX, baseY + 6.8);
    ctx.closePath();
    ctx.fillStyle = CHAR.scarf;
    ctx.fill();
    ctx.strokeStyle = CHAR.outline;
    ctx.lineWidth = 2.1;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(baseX + dir * 7, baseY - 3 + sway * 0.25);
    ctx.quadraticCurveTo(baseX + dir * 16, baseY + 2 + sway * 0.65, tipX + dir * 2, tipY + 1.2);
    ctx.strokeStyle = CHAR.scarfLight;
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  }

  function drawLantern(ctx, handX, handY, o) {
    const swing = Math.sin(o.time * 0.0034 + 0.4) * 0.1 + (o.moving ? Math.sin(o.time * 0.018) * 0.1 : 0);
    ctx.save();
    ctx.translate(handX, handY);
    ctx.rotate(swing);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const pulse = 0.86 + 0.14 * Math.sin(o.time * 0.0058);
    const lg = ctx.createRadialGradient(0, 11, 1, 0, 11, 36);
    lg.addColorStop(0, 'rgba(255,224,145,' + (0.56 * pulse) + ')');
    lg.addColorStop(0.4, 'rgba(255,198,98,' + (0.22 * pulse) + ')');
    lg.addColorStop(1, 'rgba(255,190,80,0)');
    ctx.fillStyle = lg;
    ctx.beginPath();
    ctx.arc(0, 11, 36, 0, TAU);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = CHAR.outline;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, 4.4);
    ctx.stroke();

    rr(ctx, -4.2, 3.9, 8.4, 3.2, 1.4);
    ctx.fillStyle = CHAR.goldShade;
    ctx.fill();
    ctx.strokeStyle = CHAR.outline;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    rr(ctx, -5.8, 6.7, 11.6, 13.6, 3.6);
    ctx.fillStyle = '#c28b35';
    ctx.fill();
    ctx.strokeStyle = CHAR.outline;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    rr(ctx, -4.2, 8.2, 8.4, 10.6, 2.4);
    const ig = ctx.createLinearGradient(0, 8, 0, 19);
    ig.addColorStop(0, '#fff8d8');
    ig.addColorStop(0.58, '#ffd56e');
    ig.addColorStop(1, '#f3a63f');
    ctx.fillStyle = ig;
    ctx.fill();

    ctx.fillStyle = 'rgba(255,255,242,.92)';
    ctx.beginPath();
    ctx.ellipse(-0.6, 13.2, 1.7, 3.2, -0.1, 0, TAU);
    ctx.fill();

    rr(ctx, -4.8, 19.5, 9.6, 2.7, 1.2);
    ctx.fillStyle = CHAR.goldShade;
    ctx.fill();
    ctx.strokeStyle = CHAR.outline;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.strokeStyle = CHAR.outline;
    ctx.lineWidth = 1.15;
    ctx.beginPath();
    ctx.moveTo(0, 7);
    ctx.lineTo(0, 19.2);
    ctx.stroke();
    ctx.restore();
  }

  function drawExplorer(ctx, view, o) {
    const stride = o.moving ? o.stride : 0;

    drawScarfTail(ctx, o);

    if (view === 'side') {
      drawBoot(ctx, -5 + stride * 4.6, -4.2 - Math.max(0, stride) * 2.3, 7.2, 8.6);
      drawBoot(ctx, 5 - stride * 4.6, -4.2 - Math.max(0, -stride) * 2.3, 7.2, 8.6);
    } else {
      drawBoot(ctx, -7, -4.2 - Math.max(0, stride) * 2.3, 7.4, 8.6);
      drawBoot(ctx, 7, -4.2 - Math.max(0, -stride) * 2.3, 7.4, 8.6);
    }

    /* 束腰外衣 */
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-10.5, -36);
    ctx.quadraticCurveTo(-15.8, -25, -14.2, -9.2);
    ctx.quadraticCurveTo(0, -5.8, 14.2, -9.2);
    ctx.quadraticCurveTo(15.8, -25, 10.5, -36);
    ctx.closePath();
    const tg = ctx.createLinearGradient(-12, -36, 10, -8);
    tg.addColorStop(0, CHAR.cloakLight);
    tg.addColorStop(0.5, CHAR.cloak);
    tg.addColorStop(1, CHAR.cloakShade);
    ctx.fillStyle = tg;
    ctx.fill();
    ctx.strokeStyle = CHAR.outline;
    ctx.lineWidth = 2.3;
    ctx.lineJoin = 'round';
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-13.2, -11);
    ctx.quadraticCurveTo(0, -7.8, 13.2, -11);
    ctx.strokeStyle = 'rgba(255,208,104,.62)';
    ctx.lineWidth = 1.3;
    ctx.lineCap = 'round';
    ctx.stroke();

    rr(ctx, -14.5, -18.6, 29, 4.5, 1.5);
    ctx.fillStyle = CHAR.gold;
    ctx.fill();
    ctx.strokeStyle = CHAR.outline;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    const buckleX = view === 'side' ? 2.2 : 0;
    rr(ctx, buckleX - 2.9, -19.4, 5.8, 6.1, 1.5);
    ctx.fillStyle = CHAR.goldLight;
    ctx.fill();
    ctx.strokeStyle = CHAR.outline;
    ctx.lineWidth = 1.15;
    ctx.stroke();
    ctx.restore();

    /* 奶油色小斗篷 */
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-12.5, -37.5);
    ctx.quadraticCurveTo(-19, -30, -16.5, -21.6);
    ctx.quadraticCurveTo(-11, -17.6, -5, -22.1);
    ctx.quadraticCurveTo(1, -17.5, 7, -21.6);
    ctx.quadraticCurveTo(17.5, -28, 12.5, -37.5);
    ctx.closePath();
    const cg = ctx.createLinearGradient(-12, -39, 11, -20);
    cg.addColorStop(0, CHAR.hoodLight);
    cg.addColorStop(0.55, CHAR.hood);
    cg.addColorStop(1, CHAR.hoodShade);
    ctx.fillStyle = cg;
    ctx.fill();
    ctx.strokeStyle = CHAR.outline;
    ctx.lineWidth = 2.3;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-8, -34);
    ctx.quadraticCurveTo(-11.5, -28, -9, -23);
    ctx.strokeStyle = 'rgba(139,107,62,.4)';
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-15, -22);
    ctx.quadraticCurveTo(-10, -19.2, -5, -22.6);
    ctx.quadraticCurveTo(1, -18.4, 7, -22.2);
    ctx.strokeStyle = 'rgba(255,251,238,.55)';
    ctx.lineWidth = 1.15;
    ctx.stroke();
    ctx.restore();

    /* 围巾环与结 */
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-11, -34);
    ctx.quadraticCurveTo(0, -29.4, 12, -33.4);
    ctx.quadraticCurveTo(14, -29.6, 12, -26.8);
    ctx.quadraticCurveTo(0, -23.2, -11, -28.4);
    ctx.quadraticCurveTo(-13.2, -31, -11, -34);
    ctx.closePath();
    const sg = ctx.createLinearGradient(0, -35, 0, -25);
    sg.addColorStop(0, CHAR.scarfLight);
    sg.addColorStop(0.45, CHAR.scarf);
    sg.addColorStop(1, CHAR.scarfShade);
    ctx.fillStyle = sg;
    ctx.fill();
    ctx.strokeStyle = CHAR.outline;
    ctx.lineWidth = 2.1;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-8, -31.4);
    ctx.quadraticCurveTo(1, -28.3, 9, -30.9);
    ctx.strokeStyle = 'rgba(255,212,196,.6)';
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'round';
    ctx.stroke();

    const kx = view === 'side' ? 8.5 : 5.6;
    const ky = -26.6;
    const tailSway = Math.sin(o.time * 0.007 + 1.3) * 1.3 + (o.moving ? Math.sin(o.time * 0.018 + 0.5) * 1.6 : 0);
    ctx.beginPath();
    ctx.moveTo(kx - 0.5, ky + 1.2);
    ctx.quadraticCurveTo(kx + 2.2, ky + 5.6, kx + 4.3, ky + 8.2 + tailSway);
    ctx.strokeStyle = CHAR.outline;
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(kx - 0.5, ky + 1.2);
    ctx.quadraticCurveTo(kx + 2.2, ky + 5.6, kx + 4.2, ky + 7.9 + tailSway);
    ctx.strokeStyle = CHAR.scarf;
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(kx, ky, 4.2, 3.5, -0.3, 0, TAU);
    ctx.fillStyle = CHAR.scarf;
    ctx.fill();
    ctx.strokeStyle = CHAR.outline;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.restore();

    /* 兜帽与脸 */
    if (view === 'side') {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(-12, -30.5);
      ctx.bezierCurveTo(-18, -35.5, -18.5, -49, -9.5, -57);
      ctx.bezierCurveTo(-2, -63.5, 11, -62, 15.5, -53);
      ctx.bezierCurveTo(19.5, -45.5, 16.5, -35.5, 9.5, -30.5);
      ctx.bezierCurveTo(2, -26.5, -6.5, -26.5, -12, -30.5);
      ctx.closePath();
      const hg = ctx.createLinearGradient(-12, -59, 12, -30);
      hg.addColorStop(0, CHAR.hoodLight);
      hg.addColorStop(0.55, CHAR.hood);
      hg.addColorStop(1, CHAR.hoodShade);
      ctx.fillStyle = hg;
      ctx.fill();
      ctx.strokeStyle = CHAR.outline;
      ctx.lineWidth = 2.4;
      ctx.lineJoin = 'round';
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(-10, -53);
      ctx.bezierCurveTo(-5, -59, 4, -60.5, 10.5, -56);
      ctx.strokeStyle = 'rgba(255,253,244,.78)';
      ctx.lineWidth = 1.8;
      ctx.lineCap = 'round';
      ctx.stroke();

      ctx.beginPath();
      ctx.ellipse(4.6, -45.8, 9.5, 10.6, 0, 0, TAU);
      const fg = ctx.createLinearGradient(0, -56, 0, -35);
      fg.addColorStop(0, '#f9d7b5');
      fg.addColorStop(1, CHAR.face);
      ctx.fillStyle = fg;
      ctx.fill();
      ctx.strokeStyle = CHAR.outline;
      ctx.lineWidth = 1.9;
      ctx.stroke();

      ctx.beginPath();
      ctx.ellipse(4.4, -50.6, 9.2, 7.3, 0.05, Math.PI * 1.04, Math.PI * 1.9);
      ctx.strokeStyle = 'rgba(122,88,54,.44)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = 'rgba(235,126,112,.4)';
      ctx.beginPath();
      ctx.ellipse(2.8, -40.6, 3.1, 1.9, 0, 0, TAU);
      ctx.fill();
      drawEye(ctx, 6.8, -45.8, 1.55, 2.05);
      drawEye(ctx, 11.2, -45.5, 1.35, 1.85);
      ctx.beginPath();
      ctx.moveTo(8.7, -39.7);
      ctx.quadraticCurveTo(10.5, -38.1, 12.1, -39.7);
      ctx.strokeStyle = '#7d4236';
      ctx.lineWidth = 1.35;
      ctx.lineCap = 'round';
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(13.2, -53);
      ctx.quadraticCurveTo(17.5, -46, 13, -38);
      ctx.strokeStyle = 'rgba(255,248,232,.55)';
      ctx.lineWidth = 1.5;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(0, -45.5, 16.2, 17.4, 0, 0, TAU);
      const hg2 = ctx.createLinearGradient(-12, -62, 12, -30);
      hg2.addColorStop(0, CHAR.hoodLight);
      hg2.addColorStop(0.55, CHAR.hood);
      hg2.addColorStop(1, CHAR.hoodShade);
      ctx.fillStyle = hg2;
      ctx.fill();
      ctx.strokeStyle = CHAR.outline;
      ctx.lineWidth = 2.4;
      ctx.stroke();

      if (view === 'front') {
        ctx.beginPath();
        ctx.ellipse(0, -44.7, 10.7, 11.2, 0, 0, TAU);
        const fg2 = ctx.createLinearGradient(0, -56, 0, -34);
        fg2.addColorStop(0, '#f9d7b5');
        fg2.addColorStop(1, CHAR.face);
        ctx.fillStyle = fg2;
        ctx.fill();
        ctx.strokeStyle = CHAR.outline;
        ctx.lineWidth = 1.9;
        ctx.stroke();

        ctx.beginPath();
        ctx.ellipse(0, -50, 10.2, 7.6, 0, Math.PI * 1.04, Math.PI * 1.96);
        ctx.strokeStyle = 'rgba(122,88,54,.44)';
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.fillStyle = 'rgba(235,126,112,.42)';
        ctx.beginPath(); ctx.ellipse(-6.4, -39.7, 2.6, 1.7, 0, 0, TAU); ctx.fill();
        ctx.beginPath(); ctx.ellipse(6.4, -39.7, 2.6, 1.7, 0, 0, TAU); ctx.fill();
        drawEye(ctx, -4.6, -45.4, 1.65, 2.15);
        drawEye(ctx, 4.6, -45.4, 1.65, 2.15);
        ctx.beginPath();
        ctx.moveTo(-2.3, -39.5);
        ctx.quadraticCurveTo(0, -37.5, 2.3, -39.5);
        ctx.strokeStyle = '#7d4236';
        ctx.lineWidth = 1.45;
        ctx.lineCap = 'round';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(0, -46, 13.5, Math.PI * 1.08, Math.PI * 1.58);
        ctx.strokeStyle = 'rgba(255,253,244,.78)';
        ctx.lineWidth = 1.8;
        ctx.lineCap = 'round';
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(0, -61.5);
        ctx.quadraticCurveTo(2.2, -46, 0, -29.8);
        ctx.strokeStyle = 'rgba(138,106,62,.36)';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(-1, -46, 13.2, Math.PI * 1.08, Math.PI * 1.55);
        ctx.strokeStyle = 'rgba(255,253,244,.75)';
        ctx.lineWidth = 1.8;
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.save();
        ctx.translate(0, -45.5);
        ctx.shadowColor = 'rgba(255,205,100,.8)';
        ctx.shadowBlur = 7;
        starPath(ctx, 0, 0, 6.2, 2.5, 4, -Math.PI / 2);
        ctx.fillStyle = CHAR.gold;
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = CHAR.outline;
        ctx.lineWidth = 1.25;
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }

    /* 手臂与提灯 */
    ctx.save();
    const handX = 17;
    const handY = -24.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(8, -31);
    ctx.quadraticCurveTo(13, -29.5, handX - 1, handY);
    ctx.strokeStyle = CHAR.outline;
    ctx.lineWidth = 9.2;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(8, -31);
    ctx.quadraticCurveTo(13, -29.5, handX - 1, handY);
    ctx.strokeStyle = CHAR.hood;
    ctx.lineWidth = 5.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(handX - 1, handY, 3.1, 0, TAU);
    ctx.fillStyle = CHAR.face;
    ctx.fill();
    ctx.strokeStyle = CHAR.outline;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.restore();
    drawLantern(ctx, handX, handY, o);
  }

  global.MazeCharacter = { drawExplorer: drawExplorer };
})(window);
