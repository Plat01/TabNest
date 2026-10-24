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
  copyIfPresent(join(root, 'src/ui/common'), join(outDir, 'common'));

  const entries = [
    ['src/background/index.ts', 'background.js'],
    ['src/ui/popup/popup.ts', 'popup.js'],
    ['src/ui/sidebar/sidebar.ts', 'sidebar.js'],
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
  // Цели прототипов: расширение целиком лежит в prototypes/<target>/
  const protoDir = join(root, 'prototypes', target);
  if (!existsSync(protoDir)) {
    console.error(`Каталог прототипа не найден: prototypes/${target}`);
    process.exit(1);
  }
  cpSync(protoDir, outDir, {
    recursive: true,
    filter: (src) => !src.endsWith('.md') && !src.split(/[\\/]/).includes('node_modules'),
  });
  console.log(`скопировано: prototypes/${target} -> build/${target}`);

  // Каждый .ts в корне прототипа собирается в одноимённый .js
  for (const name of readdirSync(protoDir)) {
    const p = join(protoDir, name);
    if (statSync(p).isFile() && name.endsWith('.ts')) {
      await bundle(join('prototypes', target, name), name.replace(/\.ts$/, '.js'));
    }
  }
  console.log(`Цель ${target}: готово`);
}
