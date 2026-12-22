export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export interface Point {
  x: number;
  y: number;
}

export class CoordinateSpace {
  screenWidth: number;
  screenHeight: number;
  scale: number;
  width: number;
  height: number;
  constructor(width: number, height: number) {
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width <= 0 ||
      height <= 0 ||
      width > 16384 ||
      height > 16384
    )
      throw new Error("Invalid display dimensions.");
    this.screenWidth = width;
    this.screenHeight = height;
    this.scale = Math.min(1, 1568 / Math.max(width, height), Math.sqrt(1150000 / (width * height)));
    this.width = Math.round(width * this.scale);
    this.height = Math.round(height * this.scale);
  }
  point(x: number, y: number): Point {
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= this.width || y >= this.height) {
      throw new Error("Coordinates are outside the screenshot. Observe again.");
    }
    return {
      x: Math.min(this.screenWidth - 1, Math.round(x / this.scale)),
      y: Math.min(this.screenHeight - 1, Math.round(y / this.scale)),
    };
  }
  bounds(rect: Bounds): Bounds {
    return {
      left: Math.round(rect.left * this.scale),
      top: Math.round(rect.top * this.scale),
      right: Math.round(rect.right * this.scale),
      bottom: Math.round(rect.bottom * this.scale),
    };
  }
  describe(): string {
    return `Coordinate space ${this.width}x${this.height} (screen ${this.screenWidth}x${this.screenHeight}). All bounds and x/y use the screenshot grid.`;
  }
}

export function contains(bounds: Bounds, point: Point): boolean {
  return point.x >= bounds.left && point.x < bounds.right && point.y >= bounds.top && point.y < bounds.bottom;
}
