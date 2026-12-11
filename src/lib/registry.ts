// Verify the exact UTF-8 payload the registry signed, before reading any entries.
const key = '98b4ce0b61f8de3f4b29248c8a635d32d0891cec315e987c5a945d2824e3590e';
const origins = ['https://plugins.sunbird.tools', 'https://sunbird-tools.github.io/plugins'];
const bytes = (hex: string) =>
   Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));

interface Release {
   name: string;
   description: string;
   version: string;
   warning?: string;
   sha256: string;
   platform?: string[];
   'min-sunbird'?: string;
}

export type RegistryPlugin = Release & { url: string };

// A null entry hides the copy still bundled in older site archives.
type Catalog = Map<string, RegistryPlugin | null>;

export async function verifyIndex(text: string, origin: string, loader: string) {
   if (text.length > 1 << 20) throw new Error('Plugin registry too large');
   const { payload, signature } = JSON.parse(text);
   if (typeof payload !== 'string' || !/^[0-9a-f]{128}$/.test(signature))
      throw new Error('Bad index');
   const publicKey = await crypto.subtle.importKey('raw', bytes(key), 'Ed25519', false, ['verify']);
   if (
      !(await crypto.subtle.verify(
         'Ed25519',
         publicKey,
         bytes(signature),
         new TextEncoder().encode(payload),
      ))
   )
      throw new Error('Invalid plugin registry signature');
   const data = JSON.parse(payload);
   if (
      data.schema !== 1 ||
      !Array.isArray(data.plugins) ||
      typeof data['min-sunbird'] !== 'string' ||
      !data['min-sunbird']
   )
      throw new Error('Unknown registry schema');
   const releases: Catalog = new Map();
   const compatible = loader >= data['min-sunbird'];
   // The signed list is newest first within each plugin.
   for (const plugin of data.plugins) {
      const { name, version, sha256, format } = plugin;
      if (
         !/^[a-z][a-z0-9-]{0,63}$/.test(name) ||
         !/^\d+\.\d+\.\d+$/.test(version) ||
         !/^[a-f0-9]{64}$/.test(sha256) ||
         format !== 'wasm'
      )
         throw new Error('Invalid plugin release');
      if (releases.get(name)) continue;
      if (!compatible || (plugin['min-sunbird'] && plugin['min-sunbird'] > loader)) {
         releases.set(name, null);
         continue;
      }
      releases.set(name, { ...plugin, url: origin + '/' + name + '/' + version + '/plugin.wasm' });
   }
   return releases;
}

async function load() {
   const get = async (url: string) => {
      const response = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.text();
   };
   const loader: string = JSON.parse(await get('/version.json')).loader;
   for (const origin of origins) {
      try {
         return await verifyIndex(await get(origin + '/index.json'), origin, loader);
      } catch {
         // A stale mirror must never make the local catalog unavailable.
      }
   }
   return new Map<string, RegistryPlugin>();
}

// Share one verified snapshot between the selection UI and the patcher.
let snapshot: Promise<Catalog> | undefined;
export const registry = () => (snapshot ??= load().catch(() => new Map<string, RegistryPlugin>()));

export async function downloadPlugin(plugin: RegistryPlugin) {
   const response = await fetch(plugin.url);
   if (!response.ok) throw new Error(plugin.name + ' download failed');
   const data = await response.arrayBuffer();
   const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
   const expected = bytes(plugin.sha256);
   if (!digest.every((byte, i) => byte === expected[i]))
      throw new Error(plugin.name + ' failed SHA-256 verification');
   return new Uint8Array(data);
}
