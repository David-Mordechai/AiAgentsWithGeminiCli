export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export class MotionDetector {
  private sensitivity: number;
  private threshold: number;

  /**
   * @param sensitivity 0-100, lower is more sensitive (default 20).
   * @param threshold Percentage of changed pixels required to trigger motion (0-1, default 0.005).
   */
  constructor(sensitivity = 20, threshold = 0.005) {
    this.sensitivity = sensitivity;
    this.threshold = threshold;
  }

  detect(current: ImageData, previous: ImageData): BoundingBox | null {
    if (current.width !== previous.width || current.height !== previous.height) {
      return null;
    }

    const length = current.data.length;
    const width = current.width;
    let changedPixels = 0;

    let minX = width;
    let maxX = 0;
    let minY = current.height;
    let maxY = 0;

    for (let i = 0; i < length; i += 4) {
      const rDiff = Math.abs(current.data[i]! - previous.data[i]!);
      const gDiff = Math.abs(current.data[i + 1]! - previous.data[i + 1]!);
      const bDiff = Math.abs(current.data[i + 2]! - previous.data[i + 2]!);

      if (rDiff > this.sensitivity || gDiff > this.sensitivity || bDiff > this.sensitivity) {
        changedPixels++;
        
        const pixelIndex = i / 4;
        const x = pixelIndex % width;
        const y = Math.floor(pixelIndex / width);

        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }

    const changeRatio = changedPixels / (length / 4);
    
    if (changeRatio > this.threshold) {
      return {
        x: minX,
        y: minY,
        width: maxX - minX,
        height: maxY - minY
      };
    }
    
    return null;
  }
}