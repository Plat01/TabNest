// Сборка TabNest. Использование: node build.mjs <target>
// Цели: chrome | firefox | p1 | p2 | p3 | p4
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const targets = ['chrome', 'firefox', 'p1', 'p2', 'p3', 'p4'];

const target = process.argv[2];
if (!targets.includes(target)) {
  console.error(`Неизвестная цель: ${target ?? '(не указана)'}. Ожидалась одна из: ${targets.join(', ')}`);
  process.exit(1);
}

const outDir = join(root, 'build', target);
mkdirSync(outDir, { recursive: true });

function copyIfPresent(src, dest, required = false) {
  if (!existsSync(src)) {
    if (required) {
      console.error(`Нет обязательного файла: ${relative(root, src)}`);
      process.exit(1);
    }
    console.log(`пропущено (пока отсутствует): ${relative(root, src)}`);
    return;
  }
  cpSync(src, dest, { recursive: true });
  console.log(`скопировано: ${relative(root, src)} -> ${relative(root, dest)}`);
}

async function bundle(srcPath, outName) {
  await build({
    entryPoints: [srcPath],
    outfile: join(outDir, outName),
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['chrome114', 'firefox138'],
    loader: { '.dat': 'text' },
    logLevel: 'info',
  });
  console.log(`собрано: ${relative(root, srcPath)} -> build/${target}/${outName}`);
}

if (target === 'chrome' || target === 'firefox') {
  copyIfPresent(join(root, 'manifests', `${target}.json`), join(outDir, 'manifest.json'), true);
  copyIfPresent(join(root, 'assets', 'icons'), join(outDir, 'icons'));
  copyIfPresent(join(root, 'data', 'psl.dat'), join(outDir, 'psl.dat'));
  copyIfPresent(join(root, 'src/ui/popup/index.html'), join(outDir, 'popup.html'));
  copyIfPresent(join(root, 'src/ui/sidebar/index.html'), join(outDir, 'sidebar.html'));
  copyIfPresent(join(root, 'src/ui/placeholder/index.html'), join(outDir, 'placeholder.html'));
  copyIfPresent(join(root, 'src/ui/common/style.css'), join(outDir, 'common/style.css'));

  const entries = [
    ['src/background/index.ts', 'background.js'],
    ['src/ui/popup/popup.ts', 'popup.js'],
    ['src/ui/sidebar/sidebar.ts', 'sidebar.js'],
    ['src/ui/placeholder/placeholder.ts', 'placeholder.js'],
  ];
  let bundled = 0;
  for (const [src, out] of entries) {
    if (existsSync(join(root, src))) {
      await bundle(src, out);
      bundled += 1;
    } else {
      console.log(`точка входа пока отсутствует, пропущена: ${src}`);
    }
  }
  console.log(`Цель ${target}: готово, точек входа собрано: ${bundled}`);
} else {
  // Цели прототипов: расширение лежит в prototypes/<dir>/, собирается в build/<target>/{chrome,firefox}
  const protoDirs = { p1: 'p1-events', p2: 'p2-snapshot', p3: 'p3-groups', p4: 'p4-stats' };
  const protoDir = join(root, 'prototypes', protoDirs[target]);
  if (!existsSync(protoDir)) {
    console.error(`Каталог прототипа не найден: prototypes/${protoDirs[target]}`);
    process.exit(1);
  }
  for (const browser of ['chrome', 'firefox']) {
    const bDir = join(outDir, browser);
    mkdirSync(bDir, { recursive: true });
    const manifestSrc = join(protoDir, `manifest-${browser}.json`);
    if (!existsSync(manifestSrc)) {
      console.error(`Нет манифеста: prototypes/${target}/manifest-${browser}.json`);
      process.exit(1);
    }
    cpSync(manifestSrc, join(bDir, 'manifest.json'));
    console.log(`скопировано: prototypes/${target}/manifest-${browser}.json -> build/${target}/${browser}/manifest.json`);

    // Каждый .ts в корне прототипа собирается в одноимённый .js
    for (const name of readdirSync(protoDir)) {
      const p = join(protoDir, name);
      if (!statSync(p).isFile()) continue;
      if (name.endsWith('.ts')) {
        await build({
          entryPoints: [p],
          outfile: join(bDir, name.replace(/\.ts$/, '.js')),
          bundle: true,
          format: 'iife',
          platform: 'browser',
          target: ['chrome114', 'firefox138'],
          logLevel: 'warning',
        });
        console.log(`собрано: prototypes/${target}/${name} -> build/${target}/${browser}/${name.replace(/\.ts$/, '.js')}`);
      } else if (name.endsWith('.html') || name.endsWith('.css') || name.endsWith('.dat')) {
        cpSync(p, join(bDir, name));
        console.log(`скопировано: prototypes/${target}/${name} -> build/${target}/${browser}/${name}`);
      }
    }
  }
  console.log(`Цель ${target}: готово`);
}
