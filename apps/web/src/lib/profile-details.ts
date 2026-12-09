export function maskPhone(phone: string) {
  return `${phone.slice(0, 3)} •••• ${phone.slice(-4)}`;
}

export async function prepareAvatar(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
    throw new Error('请选择 10 MB 以内的 JPG、PNG 或 WebP 图片。');
  }
  const image = await createImageBitmap(file).catch(() => {
    throw new Error('无法读取图片，请重新选择。');
  });
  try {
    const canvas = document.createElement('canvas');
    const size = Math.min(image.width, image.height);
    canvas.width = canvas.height = Math.min(size, 384);
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('当前浏览器无法处理头像。');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, (image.width - size) / 2, (image.height - size) / 2, size, size, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.88, 0.72, 0.5, 0.28]) {
      const encoded = canvas.toDataURL('image/jpeg', quality).split(',')[1];
      if (encoded && encoded.length <= 87_380) return encoded;
    }
    throw new Error('这张图片压缩后仍然过大，请换一张。');
  } finally {
    image.close();
  }
}
