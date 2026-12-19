/* A-Frame 1.8's three.js has a bug in ImageBitmapLoader: when a second model asks for an image
   that's still loading, it waits on a promise that resolves to nothing, so that model's texture
   stays empty and renders black. Several models here share the same checker textures.
   Fix: don't hand out images that are still loading; the browser's HTTP cache dedupes the request. */
{
  const get = THREE.Cache.get.bind(THREE.Cache);
  THREE.Cache.get = (key) => {
    const v = get(key);
    return typeof key === 'string' && key.startsWith('image-bitmap:') && v && typeof v.then === 'function'
      ? undefined
      : v;
  };
}
