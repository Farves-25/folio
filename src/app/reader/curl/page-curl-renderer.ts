import { paperGrain } from '../render/paper';
import type { ColorTransform } from '../render/paper';
import type { Fold } from './curl-geometry';
import { BASE_FRAGMENT, BASE_VERTEX, SHEET_FRAGMENT, SHEET_VERTEX } from './curl-shaders';

export type CurlQuality = 'high' | 'balanced' | 'low';
export type TextureSlot = 'front' | 'back' | 'under' | 'opposite';
export type TextureSource = HTMLCanvasElement | ImageBitmap;

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Everything needed to draw one frame of a page turn. World units are CSS px of the canvas. */
export interface CurlFrame {
  readonly spineX: number;
  readonly top: number;
  readonly pageW: number;
  readonly pageH: number;
  /** +1: the sheet lies right of the spine and turns leftwards. −1: mirrored. */
  readonly dir: 1 | -1;
  readonly fold: Fold;
  /** 'page': the back shows the `back` texture. 'paper': blank paper with the front showing through. */
  readonly backMode: 'page' | 'paper';
  /** Fade the sheet out once it crosses the spine (single-page layout). */
  readonly clipAtSpine: boolean;
  readonly spineStrength: number;
  /** Where the page revealed under the sheet sits, or null when there is none. */
  readonly underRect: Rect | null;
  /** Where the page on the other side of the spine sits, or null. */
  readonly oppositeRect: Rect | null;
}

export interface CurlColors {
  readonly transform: ColorTransform;
  /** Colour of blank paper (missing textures), before the transform. */
  readonly paper: readonly [number, number, number];
}

const MESH: Record<CurlQuality, number> = { high: 72, balanced: 48, low: 28 };
const MAX_DPR: Record<CurlQuality, number> = { high: 2, balanced: 1.5, low: 1 };
const LIGHT = (() => {
  const v = [-0.35, -0.5, 1];
  const l = Math.hypot(v[0] ?? 0, v[1] ?? 0, v[2] ?? 1);
  return v.map((c) => c / l) as [number, number, number];
})();

type GL = WebGLRenderingContext | WebGL2RenderingContext;

interface Program {
  readonly program: WebGLProgram;
  readonly uniforms: Map<string, WebGLUniformLocation>;
  readonly aPos: number;
}

/**
 * WebGL renderer for the page curl. Owns one canvas and its GL context;
 * the page-turn controller feeds it frames. If WebGL is unavailable (or the
 * context is lost and not restored) `ready` is false and the reader falls
 * back to a cross-fade.
 */
export class PageCurlRenderer {
  private gl: GL | null = null;
  private sheet: Program | null = null;
  private base: Program | null = null;
  private meshBuffer: WebGLBuffer | null = null;
  private meshIndex: WebGLBuffer | null = null;
  private meshCount = 0;
  private quadBuffer: WebGLBuffer | null = null;
  private grain: WebGLTexture | null = null;
  private readonly textures = new Map<TextureSlot, { tex: WebGLTexture; source: TextureSource | null }>();
  private cssW = 0;
  private cssH = 0;
  private maxTexture = 4096;
  private lost = false;
  private colors: CurlColors = { transform: { scale: [1, 1, 1], offset: [0, 0, 0] }, paper: [1, 1, 1] };
  private lastFrame: CurlFrame | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private quality: CurlQuality,
  ) {
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    this.init();
  }

  get ready(): boolean {
    return !!this.gl && !this.lost && !!this.sheet && !!this.base;
  }

  setQuality(quality: CurlQuality): void {
    if (quality === this.quality) return;
    this.quality = quality;
    if (this.gl) this.buildMesh(this.gl);
    this.resize(this.cssW, this.cssH);
  }

  resize(cssW: number, cssH: number): void {
    this.cssW = Math.max(1, cssW);
    this.cssH = Math.max(1, cssH);
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR[this.quality]);
    const w = Math.round(this.cssW * dpr);
    const h = Math.round(this.cssH * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.canvas.style.width = `${this.cssW}px`;
    this.canvas.style.height = `${this.cssH}px`;
  }

  setColors(colors: CurlColors): void {
    this.colors = colors;
  }

  /** Upload a page image for a slot. Re-uploading the same source is a no-op. */
  setTexture(slot: TextureSlot, source: TextureSource | null): void {
    const gl = this.gl;
    if (!gl || this.lost) return;
    let entry = this.textures.get(slot);
    if (entry && entry.source === source) return;
    if (!entry) {
      const tex = gl.createTexture();
      if (!tex) return;
      entry = { tex, source: null };
      this.textures.set(slot, entry);
    }
    entry.source = source;
    if (!source) return;
    gl.bindTexture(gl.TEXTURE_2D, entry.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.fit(source));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  clearTextures(): void {
    for (const entry of this.textures.values()) entry.source = null;
  }

  /** Redraw the last frame (e.g. after a late texture upload). */
  redraw(): void {
    if (this.lastFrame) this.render(this.lastFrame);
  }

  render(frame: CurlFrame): void {
    this.lastFrame = frame;
    const gl = this.gl;
    const sheet = this.sheet;
    const base = this.base;
    if (!gl || !sheet || !base || this.lost) return;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    // ── static layers: desk shadow, then the pages that do not move ──
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(base.program);
    this.setCommon(gl, base, frame);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    gl.enableVertexAttribArray(base.aPos);
    gl.vertexAttribPointer(base.aPos, 2, gl.FLOAT, false, 0, 0);
    this.bindTexture(gl, base, 'uGrain', 3, this.grain);
    this.drawQuad(gl, base, { x: 0, y: 0, w: this.cssW, h: this.cssH }, null, 1);
    if (frame.oppositeRect) this.drawQuad(gl, base, frame.oppositeRect, 'opposite', 0);
    if (frame.underRect) this.drawQuad(gl, base, frame.underRect, 'under', 0);

    // ── the turning sheet ──
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.useProgram(sheet.program);
    this.setCommon(gl, sheet, frame);
    this.uniform1f(gl, sheet, 'uCam', 3 * Math.max(frame.pageW, frame.pageH));
    this.uniform1f(gl, sheet, 'uBackMode', frame.backMode === 'page' ? 0 : 1);
    this.uniform1f(gl, sheet, 'uClip', frame.clipAtSpine ? 1 : 0);
    const front = this.textures.get('front');
    const back = this.textures.get('back');
    this.bindTexture(gl, sheet, 'uFront', 0, front?.source ? front.tex : null);
    this.uniform1f(gl, sheet, 'uHasFront', front?.source ? 1 : 0);
    this.bindTexture(gl, sheet, 'uBack', 1, back?.source ? back.tex : null);
    this.uniform1f(gl, sheet, 'uHasBack', back?.source ? 1 : 0);
    this.bindTexture(gl, sheet, 'uGrain', 3, this.grain);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.meshBuffer);
    gl.enableVertexAttribArray(sheet.aPos);
    gl.vertexAttribPointer(sheet.aPos, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.meshIndex);
    gl.drawElements(gl.TRIANGLES, this.meshCount, gl.UNSIGNED_SHORT, 0);
  }

  dispose(): void {
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    const gl = this.gl;
    if (gl) {
      for (const entry of this.textures.values()) gl.deleteTexture(entry.tex);
      if (this.grain) gl.deleteTexture(this.grain);
      gl.deleteBuffer(this.meshBuffer);
      gl.deleteBuffer(this.meshIndex);
      gl.deleteBuffer(this.quadBuffer);
      if (this.sheet) gl.deleteProgram(this.sheet.program);
      if (this.base) gl.deleteProgram(this.base.program);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
    this.textures.clear();
    this.gl = null;
  }

  // ─── setup ──────────────────────────────────────────────────────────────

  private init(): void {
    const attrs: WebGLContextAttributes = {
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
      depth: true,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    };
    const gl = (this.canvas.getContext('webgl2', attrs) ?? this.canvas.getContext('webgl', attrs)) as GL | null;
    if (!gl) return;
    this.gl = gl;
    this.maxTexture = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, 8192);
    this.sheet = this.link(gl, SHEET_VERTEX, SHEET_FRAGMENT);
    this.base = this.link(gl, BASE_VERTEX, BASE_FRAGMENT);
    this.buildMesh(gl);
    this.quadBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    this.grain = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.grain);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, paperGrain());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  }

  private buildMesh(gl: GL): void {
    const n = MESH[this.quality];
    const verts = new Float32Array((n + 1) * (n + 1) * 2);
    let k = 0;
    for (let y = 0; y <= n; y++) {
      for (let x = 0; x <= n; x++) {
        verts[k++] = x / n;
        verts[k++] = y / n;
      }
    }
    const idx = new Uint16Array(n * n * 6);
    k = 0;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const i = y * (n + 1) + x;
        idx[k++] = i;
        idx[k++] = i + 1;
        idx[k++] = i + n + 1;
        idx[k++] = i + 1;
        idx[k++] = i + n + 2;
        idx[k++] = i + n + 1;
      }
    }
    if (this.meshBuffer) gl.deleteBuffer(this.meshBuffer);
    if (this.meshIndex) gl.deleteBuffer(this.meshIndex);
    this.meshBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.meshBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    this.meshIndex = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.meshIndex);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    this.meshCount = idx.length;
  }

  private link(gl: GL, vs: string, fs: string): Program | null {
    const compile = (type: number, src: string): WebGLShader | null => {
      const shader = gl.createShader(type);
      if (!shader) return null;
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        console.error('[Folio] page-curl shader:', gl.getShaderInfoLog(shader));
        gl.deleteShader(shader);
        return null;
      }
      return shader;
    };
    const v = compile(gl.VERTEX_SHADER, vs);
    const f = compile(gl.FRAGMENT_SHADER, fs);
    const program = gl.createProgram();
    if (!v || !f || !program) return null;
    gl.attachShader(program, v);
    gl.attachShader(program, f);
    gl.linkProgram(program);
    gl.deleteShader(v);
    gl.deleteShader(f);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error('[Folio] page-curl program:', gl.getProgramInfoLog(program));
      return null;
    }
    const uniforms = new Map<string, WebGLUniformLocation>();
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(program, i);
      if (!info) continue;
      const loc = gl.getUniformLocation(program, info.name);
      if (loc) uniforms.set(info.name, loc);
    }
    return { program, uniforms, aPos: gl.getAttribLocation(program, 'aPos') };
  }

  // ─── drawing helpers ──────────────────────────────────────────────────────

  private setCommon(gl: GL, p: Program, f: CurlFrame): void {
    const u = (name: string): WebGLUniformLocation | null => p.uniforms.get(name) ?? null;
    gl.uniform2f(u('uCanvas'), this.cssW, this.cssH);
    gl.uniform2f(u('uSpine'), f.spineX, f.top);
    gl.uniform2f(u('uPage'), f.pageW, f.pageH);
    gl.uniform1f(u('uDir'), f.dir);
    gl.uniform4f(u('uFold'), f.fold.px, f.fold.py, f.fold.dx, f.fold.dy);
    gl.uniform1f(u('uRadius'), f.fold.flat ? 0 : f.fold.radius);
    gl.uniform3f(u('uLight'), LIGHT[0], LIGHT[1], LIGHT[2]);
    gl.uniform1f(u('uSpineStrength'), f.spineStrength);
    const { scale, offset } = this.colors.transform;
    gl.uniform3f(u('uColScale'), scale[0], scale[1], scale[2]);
    gl.uniform3f(u('uColOffset'), offset[0], offset[1], offset[2]);
    gl.uniform3f(u('uPaper'), this.colors.paper[0], this.colors.paper[1], this.colors.paper[2]);
  }

  private drawQuad(gl: GL, p: Program, rect: Rect, slot: TextureSlot | null, role: number): void {
    gl.uniform4f(p.uniforms.get('uRect') ?? null, rect.x, rect.y, rect.w, rect.h);
    this.uniform1f(gl, p, 'uRole', role);
    const entry = slot ? this.textures.get(slot) : undefined;
    this.bindTexture(gl, p, 'uTex', 2, entry?.source ? entry.tex : null);
    this.uniform1f(gl, p, 'uHasTex', entry?.source ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private bindTexture(gl: GL, p: Program, name: string, unit: number, tex: WebGLTexture | null): void {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex ?? this.grain);
    const loc = p.uniforms.get(name);
    if (loc) gl.uniform1i(loc, unit);
  }

  private uniform1f(gl: GL, p: Program, name: string, value: number): void {
    const loc = p.uniforms.get(name);
    if (loc) gl.uniform1f(loc, value);
  }

  /** Downscale sources larger than the GPU's texture limit. */
  private fit(source: TextureSource): TextureSource {
    const max = this.maxTexture;
    if (source.width <= max && source.height <= max) return source;
    const s = max / Math.max(source.width, source.height);
    const c = document.createElement('canvas');
    c.width = Math.floor(source.width * s);
    c.height = Math.floor(source.height * s);
    c.getContext('2d')?.drawImage(source, 0, 0, c.width, c.height);
    return c;
  }

  private readonly onLost = (e: Event): void => {
    e.preventDefault();
    this.lost = true;
  };

  private readonly onRestored = (): void => {
    this.lost = false;
    this.textures.clear();
    this.init();
  };
}
