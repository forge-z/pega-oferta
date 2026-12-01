// Rode com: node --test src/lib/nichos.test.ts  (Node >= 22.18/23.6 remove os tipos sozinho)
import { test } from "node:test";
import assert from "node:assert/strict";

// Import dinamico com extensao .ts (exigida pelo Node) sem precisar de
// allowImportingTsExtensions no tsconfig; o tipo vem do proprio modulo.
const { classificarNichos } = (await import(new URL("./nichos.ts", import.meta.url).href)) as typeof import("./nichos");

const nichos = (titulo: string) => classificarNichos(titulo);

test('"Lampada Inteligente" nao e tech por prefixo (intel)', () => {
  assert.ok(!nichos("Lampada Inteligente Wi-Fi 10W").includes("tech"));
  assert.ok(nichos("Processador Intel Core i5 12400F").includes("tech"));
});

test('"Camiseta Manga Longa" nao e livros', () => {
  const r = nichos("Camiseta Manga Longa Masculina");
  assert.ok(!r.includes("livros"));
  assert.ok(r.includes("moda"));
});

test('"Box Banheiro" nao e livros', () => {
  assert.ok(!nichos("Box Banheiro Vidro Temperado 8mm").includes("livros"));
  assert.ok(nichos("Box de Livros Harry Potter").includes("livros"));
});

test('"Pacote de Fraldas" nao vira viagem', () => {
  const r = nichos("Pacote de Fraldas Pampers Confort Sec XG");
  assert.ok(!r.includes("viagem"));
  assert.ok(r.includes("bebes"));
  assert.ok(nichos("Pacote de Viagem para Gramado").includes("viagem"));
});

test("plurais passam a casar casa (colchoes, fogoes, lencois)", () => {
  assert.ok(nichos("Colchoes de Molas Ensacadas").includes("casa"));
  assert.ok(nichos("Fogoes 4 Bocas em Promocao").includes("casa"));
  assert.ok(nichos("Lencois 400 Fios Kit").includes("casa"));
});

test('"Livros Infantis Kit 30 Volumes" continua livros + bebes', () => {
  const r = nichos("Livros Infantis Kit 30 Volumes");
  assert.ok(r.includes("livros"));
  assert.ok(r.includes("bebes"));
});

test("outros falsos positivos: natura, bebedouro, jogo de cama, milhao", () => {
  assert.ok(!nichos("Granola Natural 1kg").includes("beleza"));
  assert.ok(nichos("Kit Natura Ekos Castanha").includes("beleza"));
  assert.ok(!nichos("Bebedouro para Gatos").includes("bebes"));
  assert.ok(!nichos("Jogo de Cama Queen 4 Pecas").includes("games"));
  assert.ok(nichos("Jogo para PS5 God of War").includes("games"));
  assert.ok(!nichos("Premio de 1 Milhao").includes("viagem"));
});

test("campainha e moveis entram em casa (apontado pelo plantao)", () => {
  assert.deepEqual(classificarNichos("Campainha Sem Fio Com Bateria Cib 101s Branca"), ["casa"]);
  assert.deepEqual(classificarNichos("Guarda-roupa Closet Modulado Valencia 199cm"), ["casa"]);
});

test("cervejeira e freezer entram em casa (rodada 2 do plantao)", () => {
  assert.deepEqual(classificarNichos("[Regional] Fischer Cervejeira Infinity Multi Frost Free 92l Preto 127v"), ["casa"]);
  assert.deepEqual(classificarNichos("Freezer Vertical Consul 159 Litros - Cvu18mb"), ["casa"]);
});

test("condicionador de ar split entra como casa, nao como beleza", () => {
  const n = nichos("Condicionador de ar split Zen Inverter Top ZICST12F-02");
  assert.ok(n.includes("casa"));
  assert.ok(!n.includes("beleza"));
});

test("condicionador de cabelo continua beleza", () => {
  assert.ok(nichos("Condicionador Wella Invigo 250ml").includes("beleza"));
});

test("degrau entra como casa", () => {
  assert.ok(nichos("Degrau Step Dots, Clingo").includes("casa"));
});

test("vocabulario do plantao: limpeza e maquiagem", () => {
  assert.ok(nichos("Omo Lava-roupas Liquido Ultra Power Frasco 1,8l").includes("casa"));
  assert.ok(nichos("Flash Limp - Mop Giratorio Fit, Balde 8 litros - MOP5010").includes("casa"));
  assert.ok(nichos("Lip Glitter Sabrina Sato Hello Kitty Chiclete 4ml").includes("beleza"));
});
