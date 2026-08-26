const { test } = require('node:test')
const assert = require('node:assert')
const { multiply, add } = require('./calc')

test('multiply: 正数相乘', () => {
  assert.strictEqual(multiply(3, 4), 12)
})

test('multiply: 含零', () => {
  assert.strictEqual(multiply(0, 5), 0)
})

test('multiply: 负数相乘', () => {
  assert.strictEqual(multiply(-2, 6), -12)
})

test('add: 基础加法', () => {
  assert.strictEqual(add(1, 2), 3)
})
