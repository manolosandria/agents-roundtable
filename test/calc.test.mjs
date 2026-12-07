import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { evaluate } from '../ejemplos/calculadora/calc.mjs';

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} ≠ ${expected}`);

test('jerarquía, paréntesis y operadores Unicode', () => {
  assert.equal(evaluate('2 + 3 * 4'), 14);
  assert.equal(evaluate('(2 + 3) * 4'), 20);
  assert.equal(evaluate('20 / 2 * 3'), 30);
  assert.equal(evaluate('8 − 2 × 3 ÷ 2'), 5);
});

test('potencias por la derecha y signos unarios', () => {
  for (const [expr, expected] of [['2^3^2', 512], ['-2^2', -4], ['(-2)^2', 4],
    ['2^-2', 0.25], ['-2^-2', -0.25], ['2--3', 5], ['--2', 2]]) {
    assert.equal(evaluate(expr), expected, expr);
  }
});

test('producto implícito y constantes', () => {
  close(evaluate('2π'), 2 * Math.PI);
  close(evaluate('2pi'), 2 * Math.PI);
  close(evaluate('2e'), 2 * Math.E);
  assert.equal(evaluate('3(4+1)'), 15);
  assert.equal(evaluate('(2+1)(3+1)'), 12);
  assert.equal(evaluate('(2+1)4'), 12);
  assert.equal(evaluate('2sin(pi/2)'), 2);
  assert.equal(evaluate('6/2(1+2)'), 9);
});

test('decimales y notación científica', () => {
  assert.equal(evaluate('.5 + 1.5'), 2);
  assert.equal(evaluate('1e3 + 2E-2'), 1000.02);
  assert.equal(evaluate('2.'), 2);
});

test('trigonometría en radianes por defecto y en grados', () => {
  close(evaluate('sin(pi/2)'), 1);
  close(evaluate('cos(pi)'), -1);
  close(evaluate('sin(30)', { angleMode: 'deg' }), 0.5);
  close(evaluate('cos(60)', { angleMode: 'deg' }), 0.5);
  close(evaluate('tan(45)', { angleMode: 'deg' }), 1);
  close(evaluate('asin(0.5)', { angleMode: 'deg' }), 30);
  close(evaluate('acos(0)', { angleMode: 'deg' }), 90);
  close(evaluate('atan(1)', { angleMode: 'deg' }), 45);
  assert.throws(() => evaluate('tan(90)', { angleMode: 'deg' }), /tangente/);
  assert.throws(() => evaluate('1', { angleMode: 'grad' }), /Modo angular/);
});

test('funciones científicas y factorial', () => {
  assert.equal(evaluate('sqrt(9)+√(16)'), 7);
  assert.equal(evaluate('√9'), 3);
  assert.equal(evaluate('√4^2'), 4);
  close(evaluate('ln(e)'), 1);
  assert.equal(evaluate('log(1000)'), 3);
  assert.equal(evaluate('abs(-4)'), 4);
  close(evaluate('exp(1)'), Math.E);
  assert.equal(evaluate('0! + 5!'), 121);
  assert.equal(evaluate('3!^2'), 36);
  assert.equal(evaluate('-3!'), -6);
});

test('errores de dominio y límites numéricos', () => {
  for (const expr of ['1/0', '1/(2-2)', '1/-0']) assert.throws(() => evaluate(expr), /División por cero/);
  assert.throws(() => evaluate('sqrt(-1)'), /no negativo/);
  assert.throws(() => evaluate('ln(0)'), /positivo/);
  assert.throws(() => evaluate('log(-1)'), /positivo/);
  for (const expr of ['(-1)!', '1.5!']) assert.throws(() => evaluate(expr), /entero no negativo/);
  assert.throws(() => evaluate('171!'), /demasiado grande/);
  for (const expr of ['1e309', '10^1000', '(-2)^0.5']) {
    assert.throws(() => evaluate(expr), /rango/);
  }
  assert.ok(Number.isFinite(evaluate('170!')));
});

test('asin y acos rechazan argumentos fuera del dominio', () => {
  for (const fn of ['asin', 'acos']) {
    for (const value of [-2, 2]) assert.throws(() => evaluate(`${fn}(${value})`), /fuera del dominio/);
    for (const value of [-1, 1]) assert.ok(Number.isFinite(evaluate(`${fn}(${value})`)));
  }
});

test('el motor incrustado coincide con el módulo', async () => {
  const module = (await readFile(new URL('../ejemplos/calculadora/calc.mjs', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
  const html = (await readFile(new URL('../ejemplos/calculadora/index.html', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
  const embedded = html.split('// <calc.mjs>\n')[1]?.split('// </calc.mjs>')[0];
  assert.equal(embedded, module.replace('export function evaluate', 'function evaluate'));
});

test('errores de sintaxis claros y rechazo de código', () => {
  assert.throws(() => evaluate(''), /Escribe/);
  assert.throws(() => evaluate('2+'), /incompleta/);
  assert.throws(() => evaluate('(2+3'), /sin cerrar/);
  assert.throws(() => evaluate('2+3)'), /sin apertura/);
  assert.throws(() => evaluate('sin 30'), /Usa paréntesis/);
  assert.throws(() => evaluate('desconocida(2)'), /desconocida/);
  assert.throws(() => evaluate('2 3'), /operador/);
  assert.throws(() => evaluate('1.2.3'), /operador/);
  for (const expr of ['globalThis.process.exit()', '1;2', 'constructor(1)', '2=3']) {
    assert.throws(() => evaluate(expr));
  }
});

test('límites de longitud y profundidad evitan desbordar la pila', () => {
  assert.throws(() => evaluate('1'.repeat(4097)), /demasiado larga/);
  assert.throws(() => evaluate('('.repeat(150) + '1' + ')'.repeat(150)), /demasiados niveles/);
  assert.throws(() => evaluate('-'.repeat(150) + '1'), /demasiados niveles/);
  assert.throws(() => evaluate('2^'.repeat(150) + '1'), /demasiados niveles/);
  assert.equal(evaluate('-0'), 0);
});
