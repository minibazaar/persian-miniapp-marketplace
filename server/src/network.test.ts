import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deriveAppNetwork } from './network.js';

test('deriveAppNetwork: TON mentions classify as ton', () => {
  assert.equal(deriveAppNetwork({ descriptionEn: 'Send and receive TON inside Telegram' }), 'ton');
  assert.equal(deriveAppNetwork({ descriptionEn: 'A TON-based wallet' }), 'ton');
  assert.equal(deriveAppNetwork({ nameEn: 'Tonkeeper' }), 'ton');
  assert.equal(deriveAppNetwork({ descriptionEn: 'Buy Toncoin easily' }), 'ton');
  assert.equal(deriveAppNetwork({ descriptionEn: 'Built on The Open Network' }), 'ton');
  assert.equal(deriveAppNetwork({ descriptionFa: 'انتقال تون داخل تلگرام' }), 'ton');
  assert.equal(deriveAppNetwork({ featuresFa: ['پشتیبانی از شبکه تون'] }), 'ton');
});

test('deriveAppNetwork: TON does not fire inside unrelated words', () => {
  assert.equal(deriveAppNetwork({ descriptionEn: 'Press the button to continue' }), 'none');
  assert.equal(deriveAppNetwork({ descriptionEn: 'Watch cartoons with friends' }), 'none');
  assert.equal(deriveAppNetwork({ descriptionFa: 'هر روز می‌تونید بازی کنید' }), 'none');
});

test('deriveAppNetwork: generic crypto mentions classify as crypto', () => {
  assert.equal(deriveAppNetwork({ descriptionEn: 'A crypto trading bot' }), 'crypto');
  assert.equal(deriveAppNetwork({ descriptionEn: 'Track blockchain activity' }), 'crypto');
  assert.equal(deriveAppNetwork({ nameEn: 'Telegram Wallet' }), 'crypto');
  assert.equal(deriveAppNetwork({ descriptionEn: 'Swap on Ethereum and Solana' }), 'crypto');
  assert.equal(deriveAppNetwork({ descriptionEn: 'Prices for Bitcoin and BNB' }), 'crypto');
  assert.equal(deriveAppNetwork({ descriptionEn: 'Multi-chain portfolio tracker' }), 'crypto');
  assert.equal(deriveAppNetwork({ descriptionFa: 'ابزارهای کریپتو داخل تلگرام' }), 'crypto');
  assert.equal(deriveAppNetwork({ descriptionFa: 'داده‌های بلاک‌چین به‌صورت لحظه‌ای' }), 'crypto');
  assert.equal(deriveAppNetwork({ nameFa: 'کیف پول تلگرام' }), 'crypto');
  assert.equal(deriveAppNetwork({ featuresAr: ['محفظة رقمية'] }), 'none');
});

test('deriveAppNetwork: TON wins over generic crypto', () => {
  assert.equal(
    deriveAppNetwork({ descriptionEn: 'A crypto wallet for TON and Bitcoin' }),
    'ton',
  );
});

test('deriveAppNetwork: no network mention is none', () => {
  assert.equal(deriveAppNetwork({}), 'none');
  assert.equal(
    deriveAppNetwork({ nameFa: 'کلمه', descriptionFa: 'بازی روزانه حدس کلمه فارسی' }),
    'none',
  );
  assert.equal(
    deriveAppNetwork({ descriptionEn: 'Group management: polls, giveaways, anti-spam' }),
    'none',
  );
});
