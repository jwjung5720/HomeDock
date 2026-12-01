// The card wall's 3D picture: card faces, their colour edge, soft shadows, a floor with reflections and the
// selected card's ties as ribbons. Every word on a card is HTML laid over it (see MapView); this file draws no text.
// Frames are drawn only while something moves; a resting wall asks for none.
import * as THREE from "three";
import type { MapLink } from "../../shared/types.ts";
import { CARD_H, CARD_W, WALL_RADIUS, wallSlots, type Grid, type Slot as LayoutSlot } from "../../shared/mapStructure.ts";

/** `hit`: a search match, lit a little where it stands; `dim`: searched for and not a match */
export type SceneCard = { id: string; color: string; dim: boolean; hit?: boolean };
export type CardRect = { x: number; y: number; w: number; h: number };
/** room the floating bars take at the edges of the view, in CSS pixels */
export type Margins = { top: number; bottom: number; side: number };
type SceneTie = MapLink["type"] | "project";
type SceneLink = {from?: string; to: string; type: SceneTie};
export type SceneTheme = { dark: boolean; bg: string; accent: string; tie: Record<SceneTie, string> };

export const POOL = 12;
const FOV = 38;
const PITCH = 0.085; // the camera looks a little down at the wall, so the floor and the reflections show

const cardVert = `varying vec2 vUv; varying vec3 vN; varying vec3 vV;
  void main(){ vUv=uv; vec4 mv=modelViewMatrix*vec4(position,1.); vN=normalize(normalMatrix*normal); vV=normalize(-mv.xyz); gl_Position=projectionMatrix*mv; }`;
// the card face: a rounded rectangle with a gradient, a coloured top edge, a footer strip, a rim that lights up on
// hover and selection, and a sheen that follows the pointer
const cardFrag = `
  uniform vec2 uSize; uniform float uRadius; uniform float uHover; uniform float uFocus; uniform float uOpacity;
  uniform float uLight; uniform float uDim; uniform float uMirror; uniform vec2 uPtr; uniform vec3 uRim;
  uniform vec3 uFaceA; uniform vec3 uFaceB; uniform vec3 uFoot; uniform vec3 uBg;
  varying vec2 vUv; varying vec3 vN; varying vec3 vV;
  float sdBox(vec2 p, vec2 b, float r){ vec2 q=abs(p)-b+vec2(r); return length(max(q,0.))+min(max(q.x,q.y),0.)-r; }
  void main(){
    vec2 pos=(vUv-.5)*uSize; float d=sdBox(pos,uSize*.5,uRadius); float aa=fwidth(d);
    float m=1.-smoothstep(-aa,aa,d); if(m<.002) discard;
    vec3 col=mix(uFaceA,uFaceB,clamp(vUv.x*.55+(1.-vUv.y)*.45,0.,1.));
    float foot=step(vUv.y,.15); col=mix(col,uFoot,foot*.9);
    float bar=smoothstep(1.-.036,1.-.031,vUv.y); col=mix(col,uRim*(1.+.15*uFocus),bar);
    float border=smoothstep(-.042,-.004,d)*m;
    float keyDir=clamp(dot(normalize(pos+vec2(.0001)),normalize(vec2(-.55,1.)))*.5+.5,.2,1.);
    float fres=pow(1.-max(dot(normalize(vN),normalize(vV)),0.),2.6);
    float sheen=exp(-distance(vUv,uPtr)*3.6)*.16*uHover;
    float inner=exp(-length(vUv-vec2(.18,.88))*3.2)*(.06+.1*uFocus);
    col+=uRim*inner*(1.-uLight*.7);
    vec3 rimTint=mix(uRim,vec3(1.),keyDir*(.3+uLight*.25));
    col+=rimTint*(border*(.32+.5*uHover+.7*uFocus)+fres*.14*(1.-uLight*.5))+vec3(1.)*sheen;
    col=mix(col,uBg,uDim*.62);
    float a=m*uOpacity;
    if(uMirror>0.){ a*=smoothstep(.2,.95,vUv.y)*mix(.2,.1,uLight); }
    gl_FragColor=vec4(col,a);
    #include <colorspace_fragment>
  }`;
const plainVert = `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`;
// a soft contact shadow under each card that turns into a coloured aura when the card is chosen
const shadowFrag = `uniform vec2 uSize; uniform float uRadius; uniform float uFocus; uniform float uLight; uniform vec3 uRim; uniform float uOpacity; varying vec2 vUv;
  float sdBox(vec2 p, vec2 b, float r){ vec2 q=abs(p)-b+vec2(r); return length(max(q,0.))+min(max(q.x,q.y),0.)-r; }
  void main(){ vec2 p=(vUv-.5)*uSize*1.3; float d=sdBox(p-vec2(0.,-.05),uSize*.49,uRadius);
    float ao=(1.-smoothstep(-.02,.28,d))*mix(.55,.16,uLight); float aura=exp(-max(d,0.)*5.2)*uFocus*mix(.42,.26,uLight);
    float edge=smoothstep(0.,.14,min(min(vUv.x,1.-vUv.x),min(vUv.y,1.-vUv.y)));
    gl_FragColor=vec4(mix(vec3(0.,0.,.03),uRim,clamp(aura*2.2,0.,1.)),(ao+aura)*uOpacity*edge);
    #include <colorspace_fragment>
  }`;
// the floor: a soft spot of light and one thin arc that follows the wall
const floorFrag = `uniform vec3 uBg; uniform vec3 uSpot; uniform vec3 uTrack; uniform float uTrackAlpha; uniform float uRadius; varying vec2 vUv; varying vec3 vW;
  void main(){ vec2 c=vUv-.5; float spot=exp(-dot(c,c)*7.); float ef=1.-smoothstep(.14,.49,length(c));
    float dArc=length(vW.xz-vec2(0.,uRadius)); float tr=(1.-smoothstep(.012,.05,abs(dArc-(uRadius-1.6))))*uTrackAlpha*ef;
    gl_FragColor=vec4(mix(mix(uBg,uSpot,spot*.85),uTrack,tr),ef);
    #include <colorspace_fragment>
  }`;
const floorVert = `varying vec2 vUv; varying vec3 vW; void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`;
// a tie: solid for memo evidence and the same file, dashed for similar text
const ribbonFrag = `uniform vec3 uColor; uniform float uDash; uniform float uOpacity; varying vec2 vUv;
  void main(){ float e=smoothstep(0.,.06,vUv.x)*smoothstep(1.,.94,vUv.x); float dash=uDash>0.?step(.45,fract(vUv.x*uDash)):1.;
    if(dash<.5) discard; gl_FragColor=vec4(uColor,uOpacity*e);
    #include <colorspace_fragment>
  }`;

type Slot = {
  mesh: THREE.Mesh; mat: THREE.ShaderMaterial; shadow: THREE.ShaderMaterial; mirror: THREE.Mesh; mirrorMat: THREE.ShaderMaterial;
  id: string | null; row: number;
  pos: THREE.Vector3; goal: THREE.Vector3; yaw: number; goalYaw: number; tilt: THREE.Vector2; scale: number; opacity: number; goalOpacity: number;
  hover: number; focus: number; dim: number; goalDim: number; hit: boolean;
};

export function createCardScene(host: HTMLElement, onFrame: (rects: (CardRect | null)[], ids: (string | null)[]) => void) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "low-power" });
  const canvas = renderer.domElement;
  canvas.className = "absolute inset-0 h-full w-full";
  canvas.setAttribute("aria-hidden", "true");
  host.prepend(canvas);
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 200);
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const cardGeo = new THREE.PlaneGeometry(CARD_W, CARD_H, 10, 5);
  const shadowGeo = new THREE.PlaneGeometry(CARD_W * 1.3, CARD_H * 1.3);
  const shared = {
    uLight: { value: 0 }, uFaceA: { value: new THREE.Color() }, uFaceB: { value: new THREE.Color() }, uFoot: { value: new THREE.Color() }, uBg: { value: new THREE.Color() },
  };
  const slotFor = (): Slot => {
    const uniforms = () => ({
      uSize: { value: new THREE.Vector2(CARD_W, CARD_H) }, uRadius: { value: 0.13 }, uHover: { value: 0 }, uFocus: { value: 0 }, uOpacity: { value: 0 },
      uDim: { value: 0 }, uPtr: { value: new THREE.Vector2(0.5, 0.5) }, uRim: { value: new THREE.Color() }, uMirror: { value: 0 }, ...shared,
    });
    const mat = new THREE.ShaderMaterial({ vertexShader: cardVert, fragmentShader: cardFrag, uniforms: uniforms(), transparent: true, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(cardGeo, mat);
    mesh.visible = false;
    scene.add(mesh);
    const shadow = new THREE.ShaderMaterial({
      vertexShader: plainVert, fragmentShader: shadowFrag, transparent: true, depthWrite: false,
      uniforms: { uSize: { value: new THREE.Vector2(CARD_W, CARD_H) }, uRadius: { value: 0.13 }, uFocus: { value: 0 }, uLight: shared.uLight, uRim: { value: new THREE.Color() }, uOpacity: { value: 0 } },
    });
    const sh = new THREE.Mesh(shadowGeo, shadow);
    sh.position.z = -0.04;
    mesh.add(sh);
    const mirrorMat = new THREE.ShaderMaterial({ vertexShader: cardVert, fragmentShader: cardFrag, uniforms: uniforms(), transparent: true, depthWrite: false, side: THREE.DoubleSide });
    mirrorMat.uniforms.uMirror.value = 1;
    const mirror = new THREE.Mesh(cardGeo, mirrorMat);
    mirror.visible = false;
    scene.add(mirror);
    return {
      mesh, mat, shadow, mirror, mirrorMat, id: null, row: 0, pos: new THREE.Vector3(), goal: new THREE.Vector3(), yaw: 0, goalYaw: 0, tilt: new THREE.Vector2(),
      scale: 1, opacity: 0, goalOpacity: 0, hover: 0, focus: 0, dim: 0, goalDim: 0, hit: false,
    };
  };
  const slots = Array.from({ length: POOL }, slotFor);

  const floorUniforms = {
    uBg: { value: new THREE.Color() }, uSpot: { value: new THREE.Color() }, uTrack: { value: new THREE.Color() }, uTrackAlpha: { value: 0.1 }, uRadius: { value: WALL_RADIUS },
  };
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.ShaderMaterial({ vertexShader: floorVert, fragmentShader: floorFrag, uniforms: floorUniforms, transparent: true, depthWrite: false }));
  floor.rotation.x = -Math.PI / 2;
  floor.renderOrder = -2;
  scene.add(floor);

  const ribbons = new THREE.Group();
  scene.add(ribbons);
  const ribbonMats: THREE.ShaderMaterial[] = [];

  let theme: SceneTheme | null = null;
  let grid: Grid = { cols: 4, rows: 2 };
  let customSlots: LayoutSlot[] | undefined;
  let margins: Margins = { top: 120, bottom: 80, side: 16 };
  let width = 1, height = 1;
  let selected: string | null = null;
  let hovered: string | null = null;
  let links: SceneLink[] = [];
  let rows = 1;
  let floorY = -3;
  // the camera: where the wall is framed, plus a small turn the pointer can add by dragging
  const target = new THREE.Vector3();
  let distance = 12, goalDistance = 12, targetY = 0, goalTargetY = 0;
  const turn = new THREE.Vector2(), goalTurn = new THREE.Vector2();

  // --- drawing on demand ---
  let raf = 0, alive = true, visible = true;
  const wake = () => {
    if (raf || !alive || !visible || document.hidden) return;
    raf = requestAnimationFrame(tick);
  };
  const ease = (from: number, to: number, k: number) => (reduceMotion ? to : from + (to - from) * k);

  /** how far back the camera stands so every card of a full page fits the room between the bars */
  const fit = () => {
    const full = customSlots ?? wallSlots(grid.cols * grid.rows, grid);
    const corners: THREE.Vector3[] = [];
    for (const s of full) for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const c = new THREE.Vector3(sx * CARD_W / 2 * 1.04, sy * CARD_H / 2 * 1.04, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), s.yaw);
      corners.push(c.add(new THREE.Vector3(s.x, s.y, s.z)));
    }
    const availW = Math.max(0.2, (width - margins.side * 2) / width);
    const availH = Math.max(0.2, (height - margins.top - margins.bottom) / height);
    const probe = new THREE.PerspectiveCamera(FOV, width / height, 0.1, 200);
    const fits = (d: number) => {
      probe.position.set(0, Math.sin(PITCH) * d, Math.cos(PITCH) * d);
      probe.lookAt(0, 0, 0);
      probe.updateMatrixWorld();
      return corners.every((c) => {
        const p = c.clone().project(probe);
        return p.z < 1 && Math.abs(p.x) <= availW && Math.abs(p.y) <= availH;
      });
    };
    let lo = 2, hi = 80;
    for (let i = 0; i < 26; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid; else lo = mid;
    }
    goalDistance = hi;
    goalTargetY = 0;
  };
  /** the middle of the free room (between the bars), not the middle of the view, is where the wall's middle goes */
  const applyOffset = () => {
    const shift = (margins.top - margins.bottom) / 2;
    if (shift) camera.setViewOffset(width, height, 0, -shift, width, height);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  };

  const placeCamera = () => {
    const yaw = turn.x, pitch = PITCH + turn.y;
    target.set(0, targetY, 0);
    camera.position.set(Math.sin(yaw) * Math.cos(pitch) * distance, targetY + Math.sin(pitch) * distance, Math.cos(yaw) * Math.cos(pitch) * distance);
    camera.lookAt(target);
  };

  const corner = new THREE.Vector3();
  /** the card face on screen: the largest upright box inside it (a turned card is narrower at one end), so words never spill over its edge */
  const project = (s: Slot): CardRect | null => {
    if (!s.id || s.opacity < 0.05) return null;
    s.mesh.updateMatrixWorld();
    const pts: { x: number; y: number }[] = [];
    for (const [sx, sy] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
      corner.set(sx * CARD_W / 2, sy * CARD_H / 2, 0).applyMatrix4(s.mesh.matrixWorld).project(camera);
      if (corner.z < -1 || corner.z > 1) return null; // behind the camera
      pts.push({ x: (corner.x * 0.5 + 0.5) * width, y: (0.5 - corner.y * 0.5) * height });
    }
    const [tl, tr, bl, br] = pts;
    const left = Math.max(tl.x, bl.x), right = Math.min(tr.x, br.x), top = Math.max(tl.y, tr.y), bottom = Math.min(bl.y, br.y);
    if (right <= left || bottom <= top) return null;
    if (right < 0 || left > width || bottom < 0 || top > height) return null; // off screen
    return { x: left, y: top, w: right - left, h: bottom - top };
  };

  let last = 0;
  function tick(now: number) {
    raf = 0;
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
    last = now;
    const k = 1 - Math.pow(1 - 0.16, dt * 60); // the same easing at any frame rate
    let moving = false;
    const near = (a: number, b: number, eps = 0.002) => Math.abs(a - b) < eps;
    distance = ease(distance, goalDistance, k);
    targetY = ease(targetY, goalTargetY, k);
    turn.x = ease(turn.x, goalTurn.x, k);
    turn.y = ease(turn.y, goalTurn.y, k);
    if (!near(distance, goalDistance) || !near(targetY, goalTargetY) || !near(turn.x, goalTurn.x, 1e-4) || !near(turn.y, goalTurn.y, 1e-4)) moving = true;
    placeCamera();
    for (const s of slots) {
      if (!s.mesh.visible) continue;
      const isSel = !!s.id && s.id === selected, isHov = !!s.id && s.id === hovered;
      const roomy = grid.cols >= 3; // on a phone's one or two columns a big lift would cover the bars
      const lift = isSel ? (roomy ? 0.42 : 0.12) : isHov ? (roomy ? 0.28 : 0.08) : 0;
      const gx = s.goal.x, gy = s.goal.y + (isHov ? 0.06 : 0), gz = s.goal.z + lift;
      s.pos.set(ease(s.pos.x, gx, k), ease(s.pos.y, gy, k), ease(s.pos.z, gz, k));
      const tx = isHov ? s.tilt.y * 0.14 : 0, ty = isHov ? s.tilt.x * -0.16 : 0;
      s.mesh.rotation.x = ease(s.mesh.rotation.x, tx, k);
      s.yaw = ease(s.yaw, s.goalYaw + ty, k);
      s.mesh.rotation.y = s.yaw;
      const big = isSel ? (roomy ? 1.07 : 1.02) : isHov ? (roomy ? 1.035 : 1.01) : 1;
      s.scale = ease(s.scale, big, k);
      s.opacity = ease(s.opacity, s.goalOpacity, k);
      s.hover = ease(s.hover, isHov ? 1 : 0, k);
      const glow = isSel ? 1 : isHov ? 0.45 : s.hit ? 0.4 : 0;
      s.focus = ease(s.focus, glow, k);
      s.dim = ease(s.dim, s.goalDim, k);
      if (!near(s.pos.x, gx) || !near(s.pos.y, gy) || !near(s.pos.z, gz) || !near(s.mesh.rotation.x, tx, 1e-4) || !near(s.yaw, s.goalYaw + ty, 1e-4)
        || !near(s.scale, big, 1e-4) || !near(s.opacity, s.goalOpacity) || !near(s.hover, isHov ? 1 : 0) || !near(s.focus, glow) || !near(s.dim, s.goalDim)) moving = true;
      if (s.goalOpacity === 0 && s.opacity < 0.01) { s.mesh.visible = false; s.mirror.visible = false; s.id = null; continue; }
      s.mesh.position.copy(s.pos);
      s.mesh.scale.setScalar(s.scale);
      const u = s.mat.uniforms;
      u.uHover.value = s.hover; u.uFocus.value = s.focus; u.uOpacity.value = s.opacity; u.uDim.value = s.dim;
      s.shadow.uniforms.uFocus.value = s.focus; s.shadow.uniforms.uOpacity.value = s.opacity * (1 - s.dim * 0.6);
      if (s.mirror.visible) {
        s.mirror.position.set(s.pos.x, 2 * floorY - s.pos.y, s.pos.z);
        s.mirror.rotation.set(-s.mesh.rotation.x, s.mesh.rotation.y, 0);
        s.mirror.scale.set(s.scale, -s.scale, s.scale);
        const m = s.mirrorMat.uniforms;
        m.uOpacity.value = s.opacity; m.uDim.value = s.dim; m.uFocus.value = s.focus;
      }
    }
    if (ribbons.children.length) placeRibbons();
    renderer.render(scene, camera);
    onFrame(slots.map(project), slots.map((s) => s.id));
    if (moving) wake();
    else last = 0;
  }

  // --- ties of the selected card, as ribbons between the cards on this page ---
  const clearRibbons = () => {
    for (const r of ribbons.children as THREE.Mesh[]) r.geometry.dispose();
    ribbons.clear();
    for (const m of ribbonMats) m.dispose();
    ribbonMats.length = 0;
  };
  let ribbonKey = "";
  const placeRibbons = () => {
    const visible = new Map(slots.filter((s) => s.id && s.mesh.visible).map((s) => [s.id, s]));
    const ends = links.flatMap((link) => {
      const from = visible.get(link.from ?? selected), to = visible.get(link.to);
      return from && to ? [{ link, from, to }] : [];
    });
    const key = ends.map(({link, from, to}) => [link.from, link.to, link.type, ...from.pos.toArray().map((v) => v.toFixed(2)), ...to.pos.toArray().map((v) => v.toFixed(2))].join()).join("|");
    if (key === ribbonKey) return;
    ribbonKey = key;
    clearRibbons();
    if (!theme) return;
    for (const { link: l, from, to } of ends) {
      const direction = Math.sign(to.goal.x - from.goal.x);
      const side = l.from && Math.abs(to.goal.x - from.goal.x) > Math.abs(to.goal.y - from.goal.y);
      const a = from.pos.clone().add(new THREE.Vector3(side ? direction * CARD_W * 0.48 : 0, side ? 0 : CARD_H * (l.from ? -0.48 : 0.5), -0.02));
      const b = to.pos.clone().add(new THREE.Vector3(side ? -direction * CARD_W * 0.48 : 0, side ? 0 : CARD_H * 0.48, -0.02));
      const mid = a.clone().add(b).multiplyScalar(0.5);
      if (!l.from) { mid.y += 0.7 + a.distanceTo(b) * 0.12; mid.z -= 0.6; }
      const mat = new THREE.ShaderMaterial({
        vertexShader: plainVert, fragmentShader: ribbonFrag, transparent: true, depthWrite: false,
        uniforms: { uColor: { value: new THREE.Color(theme.tie[l.type]) }, uDash: { value: l.type !== "evidence" && l.type !== "same" ? Math.max(6, a.distanceTo(b) * 5) : 0 }, uOpacity: { value: theme.dark ? 0.9 : 0.85 } },
      });
      ribbonMats.push(mat);
      const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(a, mid, b), 40, l.type === "similar" ? 0.016 : 0.022, 6, false), mat);
      tube.renderOrder = -1;
      ribbons.add(tube);
    }
  };

  const resize = () => {
    if (!visible || !host.clientWidth || !host.clientHeight) return;
    width = Math.max(1, host.clientWidth);
    height = Math.max(1, host.clientHeight);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    applyOffset();
    fit();
    wake();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  const onVisibility = () => {
    if (document.hidden) { cancelAnimationFrame(raf); raf = 0; }
    else wake();
  };
  document.addEventListener("visibilitychange", onVisibility);
  let first = true;

  return {
    setVisible(next: boolean) {
      visible = next;
      if (visible) {
        resize();
        wake();
      } else {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    },
    setTheme(next: SceneTheme) {
      theme = next;
      const dark = next.dark;
      shared.uLight.value = dark ? 0 : 1;
      shared.uFaceA.value.set(dark ? "#232a3a" : "#ffffff");
      shared.uFaceB.value.set(dark ? "#161b27" : "#f3f5fa");
      shared.uFoot.value.set(dark ? "#1b2130" : "#eceff5");
      shared.uBg.value.set(next.bg);
      renderer.setClearColor(next.bg, 1);
      floorUniforms.uBg.value.set(next.bg);
      floorUniforms.uSpot.value.set(dark ? "#1a2131" : "#ffffff");
      floorUniforms.uTrack.value.set(dark ? "#ffffff" : "#0f172a");
      floorUniforms.uTrackAlpha.value = dark ? 0.16 : 0.13;
      ribbonKey = "";
      wake();
    },
    /** one page of cards; `enter` is the side new cards slide in from (-1 left, 1 right, 0 from behind) */
    setWall(cards: SceneCard[], g: Grid, enter: -1 | 0 | 1, layout?: LayoutSlot[]) {
      grid = g;
      customSlots = layout;
      const placed = layout ?? wallSlots(cards.length, g);
      rows = Math.max(1, ...placed.map((p) => p.row + 1));
      floorY = Math.min(...placed.map((p) => p.y), 0) - CARD_H / 2 - 0.5; // just under the lowest row
      floor.position.y = floorY;
      const free = new Set(slots.filter((s) => !cards.some((c) => c.id === s.id)));
      // a card already on the wall keeps its slot (it moves rather than blinks)
      const order = cards.map((c) => slots.find((s) => s.id === c.id && s.mesh.visible) ?? null);
      cards.forEach((c, i) => {
        const p = placed[i];
        let s = order[i];
        if (!s) {
          s = [...free][0];
          free.delete(s);
          const from = first || reduceMotion ? 0 : enter;
          s.pos.set(p.x + from * 4, p.y - (from ? 0 : 0.3), p.z - 0.8);
          s.yaw = p.yaw;
          s.opacity = 0;
          s.mesh.rotation.x = 0;
          s.scale = 1;
          s.hover = s.focus = 0;
          s.dim = c.dim ? 1 : 0;
        }
        s.id = c.id;
        s.row = p.row;
        s.goal.set(p.x, p.y, p.z);
        s.goalYaw = p.yaw;
        s.goalOpacity = 1;
        s.goalDim = c.dim ? 1 : 0;
        s.hit = !!c.hit;
        s.mesh.visible = true;
        s.mirror.visible = p.row === rows - 1;
        s.mat.uniforms.uRim.value.set(c.color);
        s.mirrorMat.uniforms.uRim.value.set(c.color);
        s.shadow.uniforms.uRim.value.set(c.color);
      });
      // a card that left the page goes at once, so nothing can still be reached under another card's name
      for (const s of free) {
        s.id = null;
        s.goalOpacity = 0;
        s.mesh.visible = false;
        s.mirror.visible = false;
      }
      first = false;
      ribbonKey = "";
      fit();
      wake();
    },
    setSelected(id: string | null, ties: SceneLink[]) {
      selected = id;
      links = ties;
      ribbonKey = "";
      if (!id) clearRibbons();
      else placeRibbons();
      wake();
    },
    setHover(id: string | null, u = 0.5, v = 0.5) {
      hovered = id;
      const s = id ? slots.find((x) => x.id === id) : null;
      if (s) {
        s.tilt.set(u - 0.5, v - 0.5);
        s.mat.uniforms.uPtr.value.set(u, 1 - v);
      }
      wake();
    },
    setMargins(m: Margins) {
      if (m.top === margins.top && m.bottom === margins.bottom && m.side === margins.side) return;
      margins = m;
      applyOffset();
      fit();
      wake();
    },
    /** dragging the empty floor turns the wall a little (it stays where it is left until the page changes) */
    turnBy(dx: number, dy: number) {
      goalTurn.set(THREE.MathUtils.clamp(goalTurn.x - dx * 0.0022, -0.32, 0.32), THREE.MathUtils.clamp(goalTurn.y + dy * 0.0016, -0.06, 0.2));
      wake();
    },
    resetTurn() {
      goalTurn.set(0, 0);
      wake();
    },
    redraw: wake,
    dispose() {
      alive = false;
      cancelAnimationFrame(raf);
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      clearRibbons();
      for (const s of slots) { s.mat.dispose(); s.shadow.dispose(); s.mirrorMat.dispose(); }
      cardGeo.dispose();
      shadowGeo.dispose();
      floor.geometry.dispose();
      (floor.material as THREE.Material).dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
export type CardScene = ReturnType<typeof createCardScene>;
