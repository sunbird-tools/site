import init, {
   Build,
   createPkcs12FromPkcs8,
   generatePkcs12,
   inspectPkcs12,
} from '../pkg/patcher_web.js';
import type {
   KeyAliasInfo,
   KeyAlgorithm,
   KeystoreInspection,
   PatchReply,
   WorkerRequest,
} from '../lib/protocol';

// tsconfig carries the DOM lib for the page, whose postMessage wants a target origin.
const scope = self as unknown as {
   onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
   postMessage(reply: PatchReply, transfer?: Transferable[]): void;
};

const ready = init();

function errorMessage(error: unknown, fallback: string): string {
   if (error instanceof Error && error.message.trim()) return error.message;
   if (typeof error === 'string' && error.trim()) return error;
   return fallback;
}

async function generateWithWebCrypto(algorithm: KeyAlgorithm): Promise<Uint8Array | null> {
   if (!globalThis.crypto?.subtle?.generateKey) return null;
   try {
      const pair =
         algorithm === 'p256'
            ? await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
                 'sign',
                 'verify',
              ])
            : await crypto.subtle.generateKey(
                 {
                    name: 'RSASSA-PKCS1-v1_5',
                    modulusLength: 4096,
                    publicExponent: new Uint8Array([1, 0, 1]),
                    hash: 'SHA-256',
                 },
                 true,
                 ['sign', 'verify'],
              );
      const pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
      return new Uint8Array(pkcs8);
   } catch {
      return null;
   }
}

scope.onmessage = async ({ data: request }) => {
   try {
      await ready;
   } catch (error) {
      scope.postMessage({
         kind: 'error',
         message: errorMessage(error, 'Failed to initialize patcher WebAssembly.'),
      });
      return;
   }

   if (request.kind === 'inspect-keystore') {
      try {
         const raw = inspectPkcs12(request.bytes, request.password);
         const inspection = JSON.parse(raw) as KeystoreInspection;
         scope.postMessage({ kind: 'keystore-inspected', inspection });
      } catch (error) {
         scope.postMessage({
            kind: 'error',
            message: errorMessage(error, 'Could not read this keystore.'),
         });
      } finally {
         request.bytes.fill(0);
      }
      return;
   }

   if (request.kind === 'generate-keystore') {
      let pkcs8: Uint8Array | null = null;
      let generated: ReturnType<typeof createPkcs12FromPkcs8> | null = null;
      try {
         // WebCrypto generates RSA-4096 orders of magnitude faster than WASM software.
         pkcs8 = await generateWithWebCrypto(request.algorithm);
         generated = pkcs8
            ? createPkcs12FromPkcs8(pkcs8, request.password, request.alias, request.commonName)
            : generatePkcs12(
                 request.algorithm,
                 request.password,
                 request.alias,
                 request.commonName,
              );
         const info = JSON.parse(generated.info) as KeyAliasInfo;
         const p12 = generated.takeP12();
         scope.postMessage({ kind: 'keystore-generated', p12, info }, [p12.buffer]);
      } catch (error) {
         scope.postMessage({
            kind: 'error',
            message: errorMessage(error, 'Could not generate a signing key.'),
         });
      } finally {
         pkcs8?.fill(0);
         generated?.free();
      }
      return;
   }

   const build = new Build();
   let signingInfo: KeyAliasInfo | null = null;
   try {
      if (request.signing.kind === 'custom') {
         try {
            const raw = build.setPkcs12(
               request.signing.p12,
               request.signing.password,
               request.signing.alias,
            );
            signingInfo = JSON.parse(raw) as KeyAliasInfo;
         } finally {
            request.signing.p12.fill(0);
         }
      }

      if (request.icon) build.setIcon(new Uint8Array(await request.icon.arrayBuffer()));

      if (request.stock) {
         // Patchers deployed before sunbird's keepStock can't leave the gate alone.
         const keepStock = (build as { keepStock?: () => void }).keepStock;
         if (!keepStock) {
            throw new Error("this site's patcher can't build stock Discord yet");
         }
         keepStock.call(build);
      }

      if (request.plugins) {
         for (const { name, bytes } of request.libraries) build.addLibrary(name, bytes);
         for (const { name, source } of request.plugins) {
            if (typeof source === 'string') build.addPlugin(name, source);
            else build.addWasmPlugin(name, source);
         }
      }

      if (request.frida) {
         for (const { name, code } of request.frida.scripts) build.addFridaScript(name, code);
         build.setFrida(request.frida.gadget, request.frida.bootstrap);
      }

      const logLine = (line: string) => scope.postMessage({ kind: 'log', line });
      const mergeBlobs = (build as { mergeBlobs?: typeof build.mergeBlobs }).mergeBlobs;
      let apk: Blob;
      if (typeof mergeBlobs === 'function') {
         for (const bytes of request.apks) {
            build.addApkBlob(new Blob([bytes.slice()]));
         }
         apk = mergeBlobs.call(build, request.packageName, request.label, logLine);
      } else {
         for (const bytes of request.apks) build.addApk(bytes);
         const parts = build.merge(request.packageName, request.label, logLine);
         apk = new Blob(parts, {
            type: 'application/vnd.android.package-archive',
         });
      }
      scope.postMessage({ kind: 'apk', apk, signing: signingInfo });
   } catch (error) {
      scope.postMessage({
         kind: 'error',
         message: errorMessage(error, 'Patching failed.'),
      });
   } finally {
      build.free();
   }
};
