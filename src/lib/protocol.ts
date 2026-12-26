export interface Library {
   name: string;
   bytes: Uint8Array;
}

/** `source` is a script, or the bytes of a wasm component. */
export interface PluginSource {
   name: string;
   source: string | Uint8Array;
}

export interface FridaScript {
   name: string;
   code: string;
}

export interface Frida {
   gadget: Uint8Array;
   bootstrap: string;
   scripts: FridaScript[];
}

export interface IpaRequest {
   ipa: Blob;
   icon: Blob | null;
   loader: Uint8Array;
   plugins: PluginSource[];
}

export type IpaReply = { kind: 'ipa'; ipa: Blob } | { kind: 'error'; message: string };

/** `plugins` is null with the runtime off, which leaves only the access patches. `stock` leaves those out too, for Discord as it ships. */
export interface PatchRequest {
   apks: Uint8Array[];
   icon: Blob | null;
   libraries: Library[];
   plugins: PluginSource[] | null;
   frida: Frida | null;
   stock: boolean;
   packageName: string;
   label: string | null;
}

export type PatchReply =
   | { kind: 'log'; line: string }
   | { kind: 'apk'; apk: Blob }
   | { kind: 'error'; message: string };
