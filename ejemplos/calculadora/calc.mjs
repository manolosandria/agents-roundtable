// evaluate('sin(30)', { angleMode: 'deg' }); El modo predeterminado es 'rad'.
// Devuelve un número finito o lanza Error con un mensaje para mostrar al usuario.
export function evaluate(expr, { angleMode = 'rad' } = {}) {
  if (typeof expr !== 'string') throw new Error('La expresión debe ser texto.');
  if (!['deg', 'rad'].includes(angleMode)) throw new Error('Modo angular inválido: usa deg o rad.');
  if (expr.length > 4096) throw new Error('La expresión es demasiado larga.');
  const source = expr.replaceAll('−', '-').replaceAll('×', '*').replaceAll('÷', '/');
  const tokens = [];
  let position = 0;
  while (position < source.length) {
    const rest = source.slice(position);
    const space = /^\s+/.exec(rest);
    if (space) { position += space[0].length; continue; }
    const number = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest);
    if (number) {
      tokens.push({ type: 'number', value: Number(number[0]) });
      position += number[0].length;
      continue;
    }
    const name = /^[a-zA-Z]+/.exec(rest);
    if (name) {
      tokens.push({ type: 'name', value: name[0].toLowerCase() });
      position += name[0].length;
      continue;
    }
    const symbol = source[position++];
    if ('+-*/^!()π√'.includes(symbol)) tokens.push({ type: symbol });
    else throw new Error(`Carácter no permitido: «${symbol}».`);
  }
  tokens.push({ type: 'end' });
  let cursor = 0;
  let depth = 0;
  const peek = () => tokens[cursor].type;
  const take = type => peek() === type && (++cursor, true);
  const finite = value => {
    if (!Number.isFinite(value)) throw new Error('El resultado está fuera del rango de números reales finitos.');
    return value;
  };
  const nested = fn => {
    if (++depth > 128) throw new Error('La expresión tiene demasiados niveles.');
    try { return fn(); } finally { depth--; }
  };
  const radians = value => angleMode === 'deg' ? value * (Math.PI / 180) : value;
  const angle = value => angleMode === 'deg' ? value * (180 / Math.PI) : value;
  const functions = {
    sin: value => Math.sin(radians(value)),
    cos: value => Math.cos(radians(value)),
    tan: value => {
      const rad = radians(value);
      if (Math.abs(Math.cos(rad)) < 1e-15) throw new Error('La tangente no está definida en este ángulo.');
      return Math.tan(rad);
    },
    asin: value => {
      if (Math.abs(value) > 1) throw new Error('asin: fuera del dominio [-1, 1].');
      return angle(Math.asin(value));
    },
    acos: value => {
      if (Math.abs(value) > 1) throw new Error('acos: fuera del dominio [-1, 1].');
      return angle(Math.acos(value));
    },
    atan: value => angle(Math.atan(value)),
    sqrt: value => {
      if (value < 0) throw new Error('La raíz cuadrada requiere un número no negativo.');
      return Math.sqrt(value);
    },
    ln: value => {
      if (value <= 0) throw new Error('El logaritmo requiere un número positivo.');
      return Math.log(value);
    },
    log: value => {
      if (value <= 0) throw new Error('El logaritmo requiere un número positivo.');
      return Math.log10(value);
    },
    abs: Math.abs,
    exp: Math.exp,
  };
  function sum() {
    let value = product();
    while (peek() === '+' || peek() === '-') {
      const op = tokens[cursor++].type;
      const right = product();
      value = finite(op === '+' ? value + right : value - right);
    }
    return value;
  }
  function product() {
    let value = unary();
    while (true) {
      if (take('*')) value = finite(value * unary());
      else if (take('/')) {
        const divisor = unary();
        if (divisor === 0) throw new Error('División por cero.');
        value = finite(value / divisor);
      } else if (['(', 'π', 'name', '√'].includes(peek()) ||
        (peek() === 'number' && [')', '!', 'π', 'name'].includes(tokens[cursor - 1]?.type))) {
        // El producto implícito tiene la misma prioridad que * y /.
        value = finite(value * unary());
      } else break;
    }
    return value;
  }
  function unary() {
    return nested(() => {
      if (take('+')) return unary();
      if (take('-')) return -unary();
      return power();
    });
  }
  function power() {
    const value = postfix();
    return take('^') ? finite(value ** unary()) : value;
  }
  function postfix() {
    let value = primary();
    while (take('!')) {
      if (!Number.isInteger(value) || value < 0) throw new Error('El factorial requiere un entero no negativo.');
      if (value > 170) throw new Error('El factorial es demasiado grande (máximo 170).');
      let result = 1;
      for (let i = 2; i <= value; i++) result *= i;
      value = result;
    }
    return value;
  }
  function primary() {
    const token = tokens[cursor];
    if (take('number')) return finite(token.value);
    if (take('π')) return Math.PI;
    if (take('(')) {
      const value = sum();
      if (!take(')')) throw new Error('Paréntesis sin cerrar.');
      return value;
    }
    if (take('√')) return functions.sqrt(unary());
    if (take('name')) {
      if (token.value === 'pi') return Math.PI;
      if (token.value === 'e') return Math.E;
      if (!Object.hasOwn(functions, token.value)) throw new Error(`Función o constante desconocida: ${token.value}.`);
      if (!take('(')) throw new Error(`Usa paréntesis para ${token.value}, por ejemplo ${token.value}(1).`);
      const argument = sum();
      if (!take(')')) throw new Error('Paréntesis sin cerrar.');
      return finite(functions[token.value](argument));
    }
    if (peek() === 'end') throw new Error('Expresión incompleta: falta un número o una función.');
    throw new Error('Se esperaba un número, una función o un paréntesis de apertura.');
  }
  if (peek() === 'end') throw new Error('Escribe una expresión.');
  const result = sum();
  if (peek() === ')') throw new Error('Paréntesis de cierre sin apertura.');
  if (peek() !== 'end') throw new Error('Falta un operador entre los valores.');
  return Object.is(result, -0) ? 0 : finite(result);
}
