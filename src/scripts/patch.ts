import { PACKAGE, SIDE_PACKAGE, type Abi } from '../lib/discord';
import { byId } from '../lib/dom';
import {
   PROXY,
   download,
   downloadDensity,
   fetchBytes,
   trackerUrl,
   tryDownload,
} from '../lib/download';
import {
   appIcon,
   checkPackage,
   chosenLabel,
   chosenPackage,
   isStock,
   readFrida,
   readPlugins,
   readSplits,
   type Splits,
} from '../lib/inputs';
import { Step, log, megabytes, resetProgress } from '../lib/progress';
import type {
   KeyAliasInfo,
   Library,
   PatchReply,
   PatchRequest,
   SigningRequest,
} from '../lib/protocol';
import { resolveSigningRequest, signingMode } from '../lib/signing';

const go = byId('go', HTMLButtonElement);
const failure = byId('err', HTMLParagraphElement);
let apkUrl: string | null = null;

function setBusy(busy: boolean) {
   go.disabled = busy;
   go.textContent = busy ? 'Patching…' : 'Patch Discord';
}

function patch(request: PatchRequest): Promise<{ apk: Blob; signing: KeyAliasInfo | null }> {
   return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('../workers/patcher.ts', import.meta.url), {
         type: 'module',
      });

      worker.onmessage = ({ data: reply }: MessageEvent<PatchReply>) => {
         if (reply.kind === 'log') return log(reply.line);
         worker.terminate();
         if (reply.kind === 'apk') resolve({ apk: reply.apk, signing: reply.signing });
         else if (reply.kind === 'error') reject(new Error(reply.message));
         else reject(new Error('Unexpected response from patcher worker.'));
      };

      worker.onerror = (event) => {
         worker.terminate();
         reject(new Error(event.message));
      };

      const buffers: Uint8Array[] = [
         ...request.apks,
         ...request.libraries.map((library) => library.bytes),
         ...(request.frida ? [request.frida.gadget] : []),
         ...(request.signing.kind === 'custom' ? [request.signing.p12] : []),
      ];
      worker.postMessage(
         request,
         buffers.map((bytes) => bytes.buffer),
      );
   });
}

async function patchAndOffer(
   code: number,
   abi: Abi,
   apks: Uint8Array[],
   icon: File | null,
   signing: SigningRequest,
) {
   // Stock Discord takes neither, whatever the plugin section still holds.
   const stock = isStock();
   const plugins = stock ? null : await readPlugins();
   const frida = stock ? null : await readFrida();
   const step = new Step(
      signing.kind === 'custom' ? 'Patch and sign (custom key)' : 'Patch and sign',
   );
   step.progress(0.5, 'working…');

   const packageName = chosenPackage();
   const side = packageName !== PACKAGE;
   const libraries: Library[] = plugins
      ? await Promise.all(
           Object.entries(abi.libraries).map(async ([name, url]) => ({
              name,
              bytes: await fetchBytes(url),
           })),
        )
      : [];

   const result = await patch({
      kind: 'patch',
      apks,
      icon,
      libraries,
      plugins,
      frida,
      stock,
      packageName,
      label: chosenLabel(side),
      signing,
   });
   step.done(megabytes(result.apk.size));

   byId('note-side', HTMLElement).hidden = !side;
   byId('note-replace', HTMLElement).hidden = side || result.signing !== null;
   byId('note-replace-custom', HTMLElement).hidden = side || result.signing === null;
   const customNote = byId('note-custom-key', HTMLElement);
   customNote.hidden = result.signing === null;
   if (result.signing) {
      byId('result-fp', HTMLElement).textContent = result.signing.sha256Fingerprint;
      byId('result-alias', HTMLElement).textContent =
         `${result.signing.alias} (${result.signing.algorithm})`;
   }
   byId('note-sunbird-update', HTMLElement).hidden = result.signing !== null;

   const link = byId('dl', HTMLAnchorElement);
   if (apkUrl) URL.revokeObjectURL(apkUrl);
   apkUrl = URL.createObjectURL(result.apk);
   link.href = apkUrl;
   link.download = `discord-${code}-${stock ? 'stock' : 'sunbird'}${side ? '-side' : ''}.apk`;
   byId('result', HTMLElement).hidden = false;
   link.scrollIntoView({ behavior: 'smooth' });
}

function fail(error: unknown) {
   console.error(error);
   failure.textContent = `Patch failed: ${error instanceof Error ? error.message : String(error)}`;
   failure.hidden = false;
   setBusy(false);
}

/** The user downloads the splits, and the patcher tells them apart by content. */
function showManual(splits: Splits) {
   const names = [
      'base',
      splits.abi.split,
      `config.${splits.density.name}`,
      splits.language,
   ].filter((name) => name !== null);

   byId('links', HTMLUListElement).replaceChildren(
      ...names.map((name) => {
         const link = Object.assign(document.createElement('a'), {
            href: trackerUrl(splits.code, name),
            target: '_blank',
            rel: 'noopener',
            textContent: `${name}.apk`,
         });
         const item = document.createElement('li');
         item.append(link);
         return item;
      }),
   );

   byId('manual', HTMLElement).hidden = false;
   setBusy(false);

   const picker = byId('files', HTMLInputElement);
   picker.onchange = async () => {
      if (!appIcon.reportValidity()) {
         picker.value = '';
         return;
      }
      try {
         setBusy(true);
         failure.hidden = true;
         const signing = await resolveSigningRequest();
         const icon = appIcon.files?.[0] ?? null;
         const files = [...(picker.files ?? [])];
         await patchAndOffer(
            splits.code,
            splits.abi,
            await Promise.all(files.map(async (file) => new Uint8Array(await file.arrayBuffer()))),
            icon,
            signing,
         );
         setBusy(false);
      } catch (error) {
         fail(error);
      }
   };
}

go.onclick = async () => {
   if (!appIcon.reportValidity()) return;
   const icon = appIcon.files?.[0] ?? null;
   if (!checkPackage()) {
      failure.textContent = `Use a valid package name like ${SIDE_PACKAGE} (not ${PACKAGE}).`;
      failure.hidden = false;
      byId('pkg', HTMLInputElement).focus();
      return;
   }

   const splits = readSplits();
   setBusy(true);
   failure.hidden = true;
   byId('manual', HTMLElement).hidden = true;
   byId('result', HTMLElement).hidden = true;
   resetProgress('android');

   // Validate custom signing credentials before downloading Discord's splits.
   let signing: SigningRequest;
   try {
      const signStep = signingMode() === 'sunbird' ? null : new Step('Verify signing key');
      signing = await resolveSigningRequest();
      signStep?.done('ready');
   } catch (error) {
      document.dispatchEvent(new CustomEvent('sunbird:open-signing'));
      return fail(error);
   }

   if (!PROXY) return showManual(splits);

   // The splits download side by side, and the first failure stops the rest.
   const downloads = new AbortController();
   const { signal } = downloads;
   const settle = <T>(promise: Promise<T>) =>
      promise.catch((error: unknown) => {
         downloads.abort();
         throw error;
      });

   try {
      const [base, abi, density, language] = await Promise.all([
         settle(download(splits.code, 'base', signal)),
         settle(download(splits.code, splits.abi.split, signal)),
         settle(downloadDensity(splits.code, splits.density, signal)),
         settle(
            splits.language
               ? tryDownload(splits.code, splits.language, signal)
               : Promise.resolve(null),
         ),
      ]);
      await patchAndOffer(
         splits.code,
         splits.abi,
         [base, abi, density, ...(language ? [language] : [])],
         icon,
         signing,
      );
      setBusy(false);
   } catch (error) {
      // fetch throws TypeError when CORS or the network blocks the proxy.
      if (!(error instanceof TypeError)) return fail(error);
      if (signing.kind === 'custom') signing.p12.fill(0);
      log(`download blocked (${error.message}); switching to manual mode`);
      showManual(splits);
   }
};
