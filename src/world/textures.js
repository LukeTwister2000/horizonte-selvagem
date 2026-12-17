import * as THREE from 'three';

export function createRadialTexture(size = 128, inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, inner);
  gradient.addColorStop(0.3, inner);
  gradient.addColorStop(1, outer);
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function createCloudTexture(size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, size, size);
  const puffs = [
    [0.28, 0.57, 0.24], [0.43, 0.43, 0.29], [0.61, 0.49, 0.3], [0.74, 0.59, 0.2], [0.49, 0.62, 0.34],
  ];
  for (const [x, y, radius] of puffs) {
    const gradient = context.createRadialGradient(x * size, y * size, 0, x * size, y * size, radius * size);
    gradient.addColorStop(0, 'rgba(255,255,255,.7)');
    gradient.addColorStop(0.42, 'rgba(250,252,250,.48)');
    gradient.addColorStop(1, 'rgba(245,250,250,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function createSignTexture(title, subtitle = '', options = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 256;
  const context = canvas.getContext('2d');
  context.fillStyle = options.background ?? '#17241e';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.strokeStyle = options.color ?? '#e3bd78';
  context.lineWidth = 6;
  context.strokeRect(13, 13, canvas.width - 26, canvas.height - 26);
  context.fillStyle = options.color ?? '#e3bd78';
  context.font = '600 54px sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(title.toUpperCase(), canvas.width / 2, subtitle ? 100 : 128, 690);
  if (subtitle) {
    context.fillStyle = '#d7dfd6';
    context.font = '28px sans-serif';
    context.fillText(subtitle.toUpperCase(), canvas.width / 2, 168, 690);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function configureGroundTexture(texture, color = false) {
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  if (color) texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
