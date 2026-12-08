// Más de 2x no se nota en puntos y cuadruplica el trabajo de la GPU.
const MAX_RATIO = 2;

export function fitCanvas(canvas, ratio) {
  const scale = Math.min(ratio || 1, MAX_RATIO);
  const width = canvas.clientWidth, height = canvas.clientHeight;
  const pixels = [Math.round(width * scale), Math.round(height * scale)];
  if (canvas.width !== pixels[0] || canvas.height !== pixels[1]) [canvas.width, canvas.height] = pixels;
  const context = canvas.getContext('2d');
  context.setTransform(scale, 0, 0, scale, 0, 0);
  return { context, width, height };
}

export function clearCanvas(canvas) {
  canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
}
