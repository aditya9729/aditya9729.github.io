(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const draw = byId('drawing');
  if (!draw) return;
  const controls = ['base', 'depth', 'phase'].map(byId);
  const branches = Array.from(document.querySelectorAll('input[name="elbow"]'));
  const svgNS = 'http://www.w3.org/2000/svg';
  const upper = 26, forearm = 19, linkRadius = 1.4;
  const post = { x: 10, y: 29, radius: 4 };
  const scale = 3.4;
  const sx = x => 190 + scale * x;
  const sy = y => 258 - scale * y;
  const point = (x, y) => ({ x, y });
  const hypot = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  function svg(type, attributes, content) {
    const element = document.createElementNS(svgNS, type);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
    if (content !== undefined) element.textContent = content;
    draw.append(element);
    return element;
  }
  function line(a, b, attr) {
    return svg('line', { x1: sx(a.x), y1: sy(a.y), x2: sx(b.x), y2: sy(b.y), ...attr });
  }
  function circle(p, radius, attr) {
    return svg('circle', { cx: sx(p.x), cy: sy(p.y), r: radius * scale, ...attr });
  }
  function path(points, attr) {
    svg('polyline', { points: points.map(p => `${sx(p.x)},${sy(p.y)}`).join(' '), fill: 'none', ...attr });
  }
  function closestDistance(p, start, end) {
    const dx = end.x - start.x, dy = end.y - start.y;
    const t = Math.max(0, Math.min(1, ((p.x - start.x) * dx + (p.y - start.y) * dy) / (dx * dx + dy * dy)));
    return hypot(p, point(start.x + dx * t, start.y + dy * t));
  }
  function pose(shoulder, target, branch) {
    const distance = hypot(shoulder, target);
    const reach = Math.max(upper - forearm, Math.min(upper + forearm, distance));
    const unit = point((target.x - shoulder.x) / distance, (target.y - shoulder.y) / distance);
    const along = (upper * upper - forearm * forearm + reach * reach) / (2 * reach);
    const lateral = branch * Math.sqrt(Math.max(0, upper * upper - along * along));
    const elbow = point(shoulder.x + along * unit.x + lateral * unit.y, shoulder.y + along * unit.y - lateral * unit.x);
    const wrist = point(shoulder.x + reach * unit.x, shoulder.y + reach * unit.y);
    const clearance = Math.min(closestDistance(post, shoulder, elbow), closestDistance(post, elbow, wrist)) - post.radius - linkRadius;
    return { elbow, wrist, clearance };
  }
  function targetAt(fraction, stops) {
    const t = fraction * (stops.length - 1);
    const i = Math.min(stops.length - 2, Math.floor(t));
    const f = t - i, a = stops[i], b = stops[i + 1];
    return point(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f);
  }
  function render() {
    const [base, depth, phase] = controls.map(input => Number(input.value));
    const branch = Number(branches.find(input => input.checked).value);
    const shoulder = point(base, 7);
    const stops = [point(-19, 29), point(-20, 37), point(-12, 43), point(-4, 47), point(0, depth)];
    const target = targetAt(phase / 100, stops);
    const { elbow, wrist, clearance } = pose(shoulder, target, branch);
    const tracking = hypot(wrist, target);
    const project = p => 180 * p.x / (p.y + 26);
    const error = Math.abs(project(wrist) - project(target));
    const hit = clearance < 0;
    draw.replaceChildren();
    svg('path', { d: `M${sx(base-45)},${sy(7)} A${45*scale},${45*scale} 0 0 1 ${sx(base+45)},${sy(7)}`, fill:'none', stroke:'#779a8c','stroke-width':1,'stroke-dasharray':'3 5' });
    circle(post, post.radius, { fill:'#d88b60', stroke:'#8b492a', 'stroke-width':1.8 });
    path(stops, { stroke:'#9b7023', 'stroke-width':2.9, 'stroke-dasharray':'5 4', 'stroke-linecap':'round','stroke-linejoin':'round' });
    stops.forEach(p => circle(p,.65,{fill:'#9b7023'}));
    svg('rect',{x:sx(base)-18,y:sy(7)-5,width:36,height:22,rx:5,fill:'#c0d4c7',stroke:'#42695a','stroke-width':1.3});
    const links = { stroke:'#2c7166', 'stroke-width':2*linkRadius*scale,'stroke-linecap':'round' };
    line(shoulder, elbow, links); line(elbow,wrist, links);
    [shoulder,elbow,wrist].forEach((p,i)=>circle(p,i===2?1.8:1.5,{fill:i===2?'#edf7f4':'#fcfdf8',stroke:'#235c50','stroke-width':2}));
    if (tracking > .1) line(wrist, target, {stroke:'#8c462e','stroke-width':1.7,'stroke-dasharray':'2 3'});
    line(point(target.x-2,target.y),point(target.x+2,target.y),{stroke:'#7b4313','stroke-width':2});
    line(point(target.x,target.y-2),point(target.x,target.y+2),{stroke:'#7b4313','stroke-width':2});
    if(hit) circle(post,post.radius+.5,{fill:'none',stroke:'#a33e22','stroke-width':2,'stroke-dasharray':'4 3'});
    svg('text',{x:12,y:21,'font-size':11,fill:'#46685b'},'Top view');
    svg('text',{x:sx(base),y:sy(7)+33,'text-anchor':'middle','font-size':11,fill:'#355e52'},'Mobile base');
    svg('path',{d:'M18 270v5h34v-5',fill:'none',stroke:'#46685b','stroke-width':1.5});
    svg('text',{x:35,y:289,'text-anchor':'middle','font-size':10,fill:'#46685b'},'10 cm');
    byId('base-value').textContent=`${base} cm`;
    byId('depth-value').textContent=`${depth} cm`;
    byId('phase-value').textContent=`${phase}%`;
    byId('projection').textContent=`${error.toFixed(1)} px`;
    byId('strip-wrist').setAttribute('cx', 160 + 1.4 * project(wrist));
    byId('strip-target').setAttribute('transform', `translate(${160 + 1.4 * project(target)} 23)`);
    byId('tracking').textContent=`${tracking.toFixed(1)} cm`;
    byId('clearance').textContent=`${clearance.toFixed(1)} cm`;
    const reachMessage = tracking > .01 ? `The wrist stops ${tracking.toFixed(1)} cm short.` : 'The wrist reaches the target.';
    const collisionMessage = hit ? `A link intersects the obstacle by ${(-clearance).toFixed(1)} cm.` : `The nearest link clears the obstacle by ${clearance.toFixed(1)} cm.`;
    const message = `${reachMessage} ${collisionMessage} Horizontal image error is ${error.toFixed(1)} px.`;
    byId('verdict').textContent=message;
    byId('scene-desc').textContent=`At ${phase}% of the path with the base at ${base} cm: ${message}`;
    controls.forEach((input,i)=>input.setAttribute('aria-valuetext',`${input.value}${i===2?' percent':' centimetres'}`));
  }
  [...controls,...branches].forEach(input=>input.addEventListener('input',render));
  render();
})();
