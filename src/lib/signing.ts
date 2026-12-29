import { byId } from './dom';
import type {
   KeyAliasInfo,
   KeyAlgorithm,
   KeystoreInspection,
   PatchReply,
   SigningRequest,
   WorkerRequest,
} from './protocol';

export type SigningMode = 'sunbird' | 'custom' | 'generate';

interface SigningState {
   mode: SigningMode;
   customFile: { name: string; bytes: Uint8Array } | null;
   customInspection: KeystoreInspection | null;
   generated: {
      fileName: string;
      p12: Uint8Array;
      info: KeyAliasInfo;
      password: string;
   } | null;
}

const state: SigningState = {
   mode: 'sunbird',
   customFile: null,
   customInspection: null,
   generated: null,
};

export function signingState(): SigningState {
   return state;
}

export function signingMode(): SigningMode {
   return state.mode;
}

export function setSigningMode(mode: SigningMode) {
   state.mode = mode;
}

export function signingSummaryLabel(): string | null {
   if (state.mode === 'custom') return 'custom key';
   if (state.mode === 'generate') return state.generated ? 'new key' : 'new key (pending)';
   return null;
}

export function runWorkerRequest(request: WorkerRequest): Promise<PatchReply> {
   return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('../workers/patcher.ts', import.meta.url), {
         type: 'module',
      });
      worker.onmessage = ({ data: reply }: MessageEvent<PatchReply>) => {
         if (reply.kind === 'log') return;
         worker.terminate();
         if (reply.kind === 'error') {
            reject(new Error(reply.message.trim() || 'Could not process the keystore.'));
         } else {
            resolve(reply);
         }
      };
      worker.onerror = (event) => {
         worker.terminate();
         reject(new Error(event.message || 'Worker failed while processing the keystore.'));
      };
      const transfer: Transferable[] = [];
      if (request.kind === 'inspect-keystore') transfer.push(request.bytes.buffer);
      worker.postMessage(request, transfer);
   });
}

export async function inspectKeystore(
   bytes: Uint8Array,
   password: string,
): Promise<KeystoreInspection> {
   // Transfer a copy so the UI retains the encrypted keystore for retries and patching.
   const reply = await runWorkerRequest({
      kind: 'inspect-keystore',
      bytes: bytes.slice(),
      password,
   });
   if (reply.kind !== 'keystore-inspected') {
      throw new Error('Unexpected response while reading the keystore.');
   }
   return reply.inspection;
}

export async function generateKeystore(options: {
   algorithm: KeyAlgorithm;
   password: string;
   alias: string;
   commonName: string;
}): Promise<{ p12: Uint8Array; info: KeyAliasInfo }> {
   const reply = await runWorkerRequest({
      kind: 'generate-keystore',
      ...options,
   });
   if (reply.kind !== 'keystore-generated') {
      throw new Error('Unexpected response while generating the keystore.');
   }
   return { p12: reply.p12, info: reply.info };
}

// Never falls back to Sunbird's shared signing key.
export async function resolveSigningRequest(): Promise<SigningRequest> {
   if (state.mode === 'sunbird') return { kind: 'sunbird' };

   if (state.mode === 'generate') {
      if (!state.generated) {
         throw new Error(
            'Generate and export a signing key first, or choose another signing method.',
         );
      }
      const savedAck = byId('gen-saved-ack', HTMLInputElement);
      if (!savedAck.checked) {
         throw new Error(
            'Confirm that you saved a backup of your new signing key before patching.',
         );
      }
      return {
         kind: 'custom',
         p12: state.generated.p12.slice(),
         password: state.generated.password,
         alias: state.generated.info.alias,
      };
   }

   if (!state.customFile) {
      throw new Error('Choose a .p12 or .pfx signing keystore file first.');
   }
   const password = byId('ks-pass', HTMLInputElement).value;
   const aliasSelect = byId('ks-alias', HTMLSelectElement);
   let inspection = state.customInspection;
   if (!inspection) {
      inspection = await inspectKeystore(state.customFile.bytes, password);
      state.customInspection = inspection;
      document.dispatchEvent(new CustomEvent('sunbird:keystore-updated'));
   }
   const chosenAlias = aliasSelect.value || inspection.selectedAlias;
   if (!chosenAlias) {
      throw new Error('Select a compatible key alias from your keystore before patching.');
   }
   const entry = inspection.aliases.find((item) => item.alias === chosenAlias);
   if (!entry?.compatible) {
      throw new Error(entry?.issue ?? 'The selected key alias cannot be used for APK signing.');
   }
   return {
      kind: 'custom',
      p12: state.customFile.bytes.slice(),
      password,
      alias: chosenAlias,
   };
}

export function triggerKeystoreDownload(p12: Uint8Array, fileName: string) {
   const blob = new Blob([p12.slice()], { type: 'application/x-pkcs12' });
   const url = URL.createObjectURL(blob);
   const link = document.createElement('a');
   link.href = url;
   link.download = fileName;
   link.click();
   // Defer revocation slightly so mobile browsers finish initiating the download.
   window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}
