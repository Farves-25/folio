import type { TurnDirection } from '../reader-controller';
import { type Fold, type Vec2, computeFold, constrainTarget, easeInOut, easeOut } from './curl-geometry';
import type { CurlFrame, Rect } from './page-curl-renderer';

/** Static description of one page turn, in world (canvas CSS px) and local sheet space. */
export interface TurnSpec {
  readonly direction: TurnDirection;
  readonly dir: 1 | -1;
  readonly spineX: number;
  readonly top: number;
  readonly pageW: number;
  readonly pageH: number;
  readonly backMode: 'page' | 'paper';
  readonly clipAtSpine: boolean;
  readonly spineStrength: number;
  readonly underRect: Rect | null;
  readonly oppositeRect: Rect | null;
  /** Page numbers shown on each surface (null = blank paper / nothing). */
  readonly pages: { readonly front: number | null; readonly back: number | null; readonly under: number | null; readonly opposite: number | null };
  /** Grabbed point of the sheet (local). */
  readonly grab: Vec2;
  /** Target position meaning "not turned" and "turned" (local). */
  readonly rest: Vec2;
  readonly done: Vec2;
  /** Page to show once the turn completes. */
  readonly targetPage: number;
}

interface Animation {
  readonly from: Vec2;
  readonly to: Vec2;
  readonly start: number;
  readonly duration: number;
  readonly lift: number;
  readonly ease: (t: number) => number;
  readonly onDone: () => void;
}

/** Live state of a turn: where the grabbed corner is, plus any running animation. */
export class PageTurn {
  target: Vec2;
  phase: 'peek' | 'drag' | 'auto' = 'peek';
  private anim: Animation | null = null;
  private readonly maxRadius: number;

  constructor(
    readonly spec: TurnSpec,
    start: Vec2 = spec.rest,
  ) {
    this.target = start;
    this.maxRadius = spec.pageW * 0.14;
  }

  get animating(): boolean {
    return this.anim !== null;
  }

  /** 0 = at rest, 1 = fully turned, measured along the rest → done axis. */
  progress(at: Vec2 = this.target): number {
    const ax = this.spec.done.x - this.spec.rest.x;
    const ay = this.spec.done.y - this.spec.rest.y;
    const len2 = ax * ax + ay * ay || 1;
    return ((at.x - this.spec.rest.x) * ax + (at.y - this.spec.rest.y) * ay) / len2;
  }

  /** World → local sheet coordinates. */
  toLocal(x: number, y: number): Vec2 {
    return { x: this.spec.dir * (x - this.spec.spineX), y: y - this.spec.top };
  }

  setTarget(m: Vec2): void {
    this.anim = null;
    this.target = constrainTarget(this.spec.grab, m, this.spec.pageH);
  }

  animateTo(to: Vec2, opts: { duration: number; lift?: number; ease?: (t: number) => number; onDone: () => void }): void {
    this.anim = {
      from: this.target,
      to,
      start: performance.now(),
      duration: Math.max(1, opts.duration),
      lift: opts.lift ?? 0,
      ease: opts.ease ?? easeOut,
      onDone: opts.onDone,
    };
  }

  /** Advance a running animation; returns false once nothing is moving. */
  tick(now: number): boolean {
    const a = this.anim;
    if (!a) return false;
    const t = Math.min(1, (now - a.start) / a.duration);
    const e = a.ease(t);
    const x = a.from.x + (a.to.x - a.from.x) * e;
    const y = a.from.y + (a.to.y - a.from.y) * e - a.lift * Math.sin(Math.PI * e);
    this.target = constrainTarget(this.spec.grab, { x, y }, this.spec.pageH);
    if (t >= 1) {
      this.target = a.to;
      this.anim = null;
      a.onDone();
      return false;
    }
    return true;
  }

  /** Jump to the end of the current animation (another turn was requested). */
  finishNow(): void {
    const a = this.anim;
    if (!a) return;
    this.target = a.to;
    this.anim = null;
    a.onDone();
  }

  fold(): Fold {
    return computeFold(this.spec.grab, this.target, this.spec.pageW, this.maxRadius);
  }

  frame(): CurlFrame {
    const s = this.spec;
    return {
      spineX: s.spineX,
      top: s.top,
      pageW: s.pageW,
      pageH: s.pageH,
      dir: s.dir,
      fold: this.fold(),
      backMode: s.backMode,
      clipAtSpine: s.clipAtSpine,
      spineStrength: s.spineStrength,
      underRect: s.underRect,
      oppositeRect: s.oppositeRect,
    };
  }
}

export { easeInOut, easeOut };
