/** Public certificate metadata returned after inspecting or generating a keystore. */
export interface KeyAliasInfo {
   alias: string;
   subject: string;
   issuer: string;
   sha256Fingerprint: string;
   algorithm: string;
   notBefore: string;
   notAfter: string;
   expired: boolean;
   chainLen: number;
   compatible: boolean;
   issue: string | null;
}

export interface KeystoreInspection {
   aliases: KeyAliasInfo[];
   selectedAlias: string | null;
}

export type KeyAlgorithm = 'rsa4096' | 'p256';

export interface CustomSigningRequest {
   p12: Uint8Array;
   password: string;
   alias: string | null;
}

export type SigningRequest = { kind: 'sunbird' } | ({ kind: 'custom' } & CustomSigningRequest);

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
   kind: 'patch';
   apks: Uint8Array[];
   icon: Blob | null;
   libraries: Library[];
   plugins: PluginSource[] | null;
   frida: Frida | null;
   stock: boolean;
   packageName: string;
   label: string | null;
   signing: SigningRequest;
}

export interface InspectKeystoreRequest {
   kind: 'inspect-keystore';
   bytes: Uint8Array;
   password: string;
}

export interface GenerateKeystoreRequest {
   kind: 'generate-keystore';
   algorithm: KeyAlgorithm;
   password: string;
   alias: string;
   commonName: string;
}

export type WorkerRequest = PatchRequest | InspectKeystoreRequest | GenerateKeystoreRequest;

export type PatchReply =
   | { kind: 'log'; line: string }
   | { kind: 'apk'; apk: Blob; signing: KeyAliasInfo | null }
   | { kind: 'keystore-inspected'; inspection: KeystoreInspection }
   | { kind: 'keystore-generated'; p12: Uint8Array; info: KeyAliasInfo }
   | { kind: 'error'; message: string };
