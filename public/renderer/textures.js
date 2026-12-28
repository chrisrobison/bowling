// Renderer: artwork painted with Canvas2D
// masking-unit artwork painted with Canvas2D
function maskingCanvas(lanes, firstLane) {
  const W = 4096, H = 640;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#05061a'); g.addColorStop(0.55, '#16124a'); g.addColorStop(1, '#2a0f45');
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  // starfield
  let s = 7;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 900; i++) {
    c.fillStyle = `rgba(255,255,255,${0.15 + rnd() * 0.6})`;
    const r = rnd() * 1.6 + 0.3;
    c.beginPath(); c.arc(rnd() * W, rnd() * H * 0.8, r, 0, 6.283); c.fill();
  }
  // neon swooshes across all lanes
  const sw = [['#ff2f8f', 120, 0.0], ['#22d3ee', 80, 1.3], ['#facc15', 46, 2.4], ['#a78bfa', 30, 3.1]];
  for (const [col, amp, ph] of sw) {
    c.strokeStyle = col; c.lineWidth = 9; c.shadowColor = col; c.shadowBlur = 30;
    c.beginPath();
    for (let x = 0; x <= W; x += 8) {
      const y = H * 0.62 + Math.sin(x / W * Math.PI * 2.0 * 2.5 + ph) * amp - x / W * 40;
      x === 0 ? c.moveTo(x, y) : c.lineTo(x, y);
    }
    c.stroke();
  }
  c.shadowBlur = 0;
  // lane numbers and pin silhouettes per lane
  const per = W / lanes;
  for (let k = 0; k < lanes; k++) {
    const cx = per * (k + 0.5);
    c.font = 'bold 82px "Trebuchet MS", Arial, sans-serif';
    c.textAlign = 'center';
    c.fillStyle = 'rgba(255,255,255,0.92)';
    c.shadowColor = '#7dd3fc'; c.shadowBlur = 18;
    c.fillText(String(firstLane + k), cx, 120);
    c.shadowBlur = 0;
    // small pin icons
    for (let j = -1; j <= 1; j++) {
      const px = cx + j * 60, py = 300;
      c.fillStyle = 'rgba(255,255,255,0.85)';
      c.beginPath();
      c.ellipse(px, py, 11, 13, 0, 0, 6.283); c.fill();
      c.beginPath(); c.ellipse(px, py + 52, 22, 34, 0, 0, 6.283); c.fill();
      c.fillRect(px - 6, py + 6, 12, 22);
      c.fillStyle = '#e11d48'; c.fillRect(px - 7, py + 14, 14, 4); c.fillRect(px - 7, py + 21, 14, 4);
    }
    // divider
    c.fillStyle = 'rgba(0,0,0,0.55)'; c.fillRect(per * k - 6, 0, 12, H);
  }
  c.fillStyle = 'rgba(0,0,0,0.6)'; c.fillRect(0, H - 26, W, 26);
  return cv;
}
