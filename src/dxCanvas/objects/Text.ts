import { generateUUID, Matrix3, Vector2 } from '../math';
import { TextStyle, TextStyleType } from '../style';
import { Creator } from '../utils';
import { IObject, Object2D, Object2DType } from './Object2D';

/* 构造参数的类型 */
export type TextType = Object2DType & {
  text?: string;
  maxWidth?: number | undefined;
  style?: TextStyleType;
  hoverStyle?: TextStyleType;
  selectStyle?: TextStyleType;
  offset?: [number, number];
};

/* 虚拟上下文对象（专供离屏文本测量，不调用 save/restore，可安全缓存最后一次 font 字符串） */
const virtuallyCtx = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
let fontMeasureEpoch = 0;
let lastVirtualFont = '';
let textMeasureCount = 0;

/** Web 字体异步加载完成后递增测量批次号，使全部 Text 尺寸缓存自动失效重测 */
export function invalidateTextMeasureCache(): void {
  fontMeasureEpoch++;
  lastVirtualFont = '';
}

/** 返回累计实际触发 Canvas measureText 测量的次数（供性能诊断与回归单测断言） */
export function getTextMeasureCount(): number {
  return textMeasureCount;
}

/* 文字对齐方式引起的偏移量 */
export const alignRatio = {
  start: 0,
  left: 0,
  center: -0.5,
  end: -1,
  right: -1
};
export const baselineRatio = {
  top: 0,
  middle: -0.5,
  bottom: -1,
  hanging: -0.05,
  alphabetic: -0.78,
  ideographic: -1
};

export class Text extends Object2D {
  private text = '';
  maxWidth: number | undefined;
  _style: TextStyle = new TextStyle();
  style: TextStyleType = {};
  offset = new Vector2(0, 0);
  pickingBuffer = 4;
  name = '文本';
  private _measureCache?: {
    epoch: number;
    text: string;
    maxWidth: number | undefined;
    font: string;
    fontSize: number;
    width: number;
    height: number;
  };
  private _lastStyleSnap?: {
    fontStyle: TextStyleType['fontStyle'];
    fontWeight: TextStyleType['fontWeight'];
    fontSize: TextStyleType['fontSize'];
    fontFamily: TextStyleType['fontFamily'];
  };
  /** 类型 */
  public get tag() { return 'Text'; }

  constructor(attr: TextType = {}) {
    super();
    this.setOption(attr);
  }

  /* 世界模型矩阵*偏移矩阵 */
  get worldMatrix(): Matrix3 {
    const { offset: { x, y } } = this;
    return super.worldMatrix.multiply(new Matrix3().makeTranslation(x, y));
  }

  /** 设置文字内容 */
  setText(text: string) {
    this.text = text;
    this._measureCache = undefined;
    this.computeBoundsBox();
  }

  /** 获取文字内容 */
  getText(): string {
    return this.text;
  }

  /* 属性设置 */
  setOption(attr: TextType) {
    for (const [key, val] of Object.entries(attr)) {
      switch (key) {
        case 'position':
        case 'scale':
        case 'offset':
          this[key].fromArray(val);
          break;
        case 'tag':
          break;
        case 'style':
          this.style = val
          this._style.setOption(val)
          break;
        default:
          this[key] = val;
      }
    }
    this._lastStyleSnap = {
      fontStyle: this.style?.fontStyle,
      fontWeight: this.style?.fontWeight,
      fontSize: this.style?.fontSize,
      fontFamily: this.style?.fontFamily
    };
    this._measureCache = undefined;
  }

  /* 文本尺寸 */
  get size(): Vector2 {
    const { _style, style, text, maxWidth } = this;
    if (style) {
      const snap = this._lastStyleSnap;
      if (
        !snap ||
        snap.fontStyle !== style.fontStyle ||
        snap.fontWeight !== style.fontWeight ||
        snap.fontSize !== style.fontSize ||
        snap.fontFamily !== style.fontFamily
      ) {
        if (style.fontStyle !== undefined) _style.fontStyle = style.fontStyle;
        if (style.fontWeight !== undefined) _style.fontWeight = style.fontWeight;
        if (style.fontSize !== undefined) _style.fontSize = style.fontSize;
        if (style.fontFamily !== undefined) _style.fontFamily = style.fontFamily;
        this._lastStyleSnap = {
          fontStyle: style.fontStyle,
          fontWeight: style.fontWeight,
          fontSize: style.fontSize,
          fontFamily: style.fontFamily
        };
      }
    }

    const fontSize = _style.fontSize || 12;
    const font = `${_style.fontStyle} ${_style.fontWeight} ${_style.fontSize}px  ${_style.fontFamily}`;
    const cached = this._measureCache;
    if (
      cached &&
      cached.epoch === fontMeasureEpoch &&
      cached.text === text &&
      cached.maxWidth === maxWidth &&
      cached.font === font &&
      cached.fontSize === fontSize
    ) {
      return new Vector2(cached.width, cached.height);
    }

    textMeasureCount++;
    if (lastVirtualFont !== font) {
      _style.setFont(virtuallyCtx);
      lastVirtualFont = font;
    }

    // Use the same runs as fillText/strokeText so kerning, ligatures and surrogate pairs stay intact.
    const lines = text.split('\n');
    let width = 0;
    for (const line of lines) if (line) width = Math.max(width, virtuallyCtx.measureText(line).width);
    const finalW = maxWidth === undefined ? width : Math.min(width, maxWidth);
    const finalH = lines.length * fontSize;
    this._measureCache = {
      epoch: fontMeasureEpoch,
      text,
      maxWidth,
      font,
      fontSize,
      width: finalW,
      height: finalH
    };
    return new Vector2(finalW, finalH);
  }

  /* 绘图 */
  drawShape(ctx: CanvasRenderingContext2D) {
    const {
      text,
      offset: { x, y },
      maxWidth
    } = this;
    // 应用样式
    const _style = this.applyStyle(ctx);
    const textBaseline = _style.textBaseline
    const lines = text.split('\n');
    let n = 0
    switch (textBaseline) {
      case 'top':
        n = 0
        break;
      case 'bottom':
        n = lines.length - 1
        break;
      default:
        n = (lines.length-1) / 2
        break;
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const lineY = y - (n - i) * (_style.fontSize || 12) + 1;
      for (const method of _style.drawOrder) {
        _style[`${method}Style`] && ctx[`${method}Text`](line, x, lineY, maxWidth);
      }
    }
  }

  /* 计算边界盒子 */
  computeBoundsBox(updateParentBoundsBox = true) {
    const {
      size,
      _style: { textAlign, textBaseline }
    } = this;

    // worldMatrix 已包含 offset 平移，局部角点仅按对齐与基线偏移计算
    const x0 = size.x * alignRatio[textAlign];
    const y0 = size.y * baselineRatio[textBaseline];
    const x1 = x0 + size.x;
    const y1 = y0 + size.y;
    const matrix = this.worldMatrix;

    this.bounds.clear();
    for (const x of [x0, x1]) for (const y of [y0, y1]) {
      this.bounds.expand(new Vector2(x, y).applyMatrix3(matrix));
    }
    updateParentBoundsBox && this.parent?.computeBoundsBox();
  }

  /** 点位是否在图形中 */
  isPointInGraph(point: Vector2) {
    if (!this.isPointInBounds(point)) return false;
    const matrix = this.worldMatrix;
    if (matrix.determinant() === 0) return false;
    const { size, _style: { textAlign, textBaseline } } = this;
    const x0 = size.x * alignRatio[textAlign];
    const y0 = size.y * baselineRatio[textBaseline];
    const local = point.clone().applyMatrix3(matrix.clone().invert());
    return local.x >= x0 && local.x <= x0 + size.x &&
      local.y >= y0 && local.y <= y0 + size.y ? this : false;
  }

  toJSON() {
    const object = super.toJSON();
    object.offset = this.offset.toArray();
    object.text = this.text;
    // object.style = JSON.parse(JSON.stringify(this.style))
    return object;
  }

  clone(): Text {
    const data = this.toJSON();
    data.uuid = generateUUID()
    return Text.one(data);
  }

  static one(data: IObject): Text {
    return new Text(data);
  }


}

Creator.register(Text);
