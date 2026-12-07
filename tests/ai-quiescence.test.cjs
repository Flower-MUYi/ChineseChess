const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const workerFile = path.join(__dirname, '../ChineseChessJS/ai-worker.js');
const source = fs.readFileSync(workerFile, 'utf8');
const expose = 'return runXiangqiAIEngine;';
assert.ok(source.includes(expose), 'Worker entry point changed');
const context = { window: {} };
vm.runInNewContext(source.replace(expose, `
  window.quiescenceProbe = (board, { difficulty, depth, alpha, beta }) => {
    currentDifficulty = difficulty;
    nodesSearched = 0;
    startTime = Date.now();
    maxTimeMs = 10000;
    stopSearch = false;
    const deep = difficulty === 'inferno';
    return {
      inCheck: isInCheck('r', board),
      legal: generateLegalMoves('r', board).length,
      captures: generateLegalMoves('r', board, true).length,
      evaluation: evaluateGrandmaster(board, 'r', deep),
      score: quiescence(board, alpha, beta, 'r', depth)
    };
  };
  ${expose}
`), context, { filename: workerFile });

function boardOf(...pieces) {
  const board = Array.from({ length: 10 }, () => Array(9).fill(null));
  for (const [r, c, color, type] of pieces) board[r][c] = { color, type };
  return board;
}

function checkedProbe(board, opts = {}) {
  const before = JSON.stringify(board);
  const result = context.window.quiescenceProbe(board, {
    difficulty: 'hard', depth: 0, alpha: -30000, beta: 30000, ...opts
  });
  assert.equal(JSON.stringify(board), before, 'search must restore the board');
  return result;
}

const redKing = [9, 4, 'r', 'k'];
const blackKing = [0, 3, 'b', 'k'];

test('hard AI retains a normal score when only quiet moves are legal', () => {
  const board = boardOf(redKing, blackKing, [6, 0, 'r', 'p'], [3, 8, 'b', 'p']);
  const result = checkedProbe(board);
  assert.equal(result.inCheck, false);
  assert.equal(result.legal, 3);
  assert.equal(result.captures, 0);
  assert.equal(result.score, result.evaluation);
  assert.equal(checkedProbe(board, { difficulty: 'inferno', depth: -1 }).score > -10000, true);
  assert.equal(checkedProbe(board, { beta: 0 }).score, 0);
});

test('actual Xiangqi stalemate remains a loss, including at cutoffs', () => {
  const board = boardOf(redKing, blackKing, [8, 8, 'b', 'r'], [1, 5, 'b', 'r']);
  const result = checkedProbe(board);
  assert.equal(result.inCheck, false);
  assert.equal(result.legal, 0);
  assert.equal(result.score, -28400);
  assert.equal(checkedProbe(board, { beta: -10000 }).score, -28400);
  assert.equal(checkedProbe(board, { depth: -6 }).score, -28340);
});

test('checkmate remains a loss, including at the depth cutoff', () => {
  const board = boardOf(redKing, blackKing, [0, 4, 'b', 'r'], [1, 5, 'b', 'r']);
  const result = checkedProbe(board);
  assert.equal(result.inCheck, true);
  assert.equal(result.legal, 0);
  assert.equal(result.score, -28900);
  assert.equal(checkedProbe(board, { depth: -6 }).score, -28840);
});
