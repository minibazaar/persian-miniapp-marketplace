/**
 * Listing-network derivation (improvement pass 2): classifies an app
 * by the blockchain network its own listing text advertises.
 *
 * This is a text-derived display label only — it never affects
 * ranking, the security green check, or trust scoring. 'ton' wins
 * over 'crypto' because TON apps are also crypto apps; the more
 * specific network is the useful label.
 */

export type AppNetwork = 'ton' | 'crypto' | 'none';

/** The listing-text fields the derivation reads (all optional). */
export interface NetworkTextInput {
  nameFa?: string;
  nameEn?: string;
  shortFa?: string;
  descriptionFa?: string;
  descriptionEn?: string;
  featuresFa?: string[];
  featuresAr?: string[];
  featuresEn?: string[];
}

// Word-boundary-ish Latin matching: "TON" must not fire inside
// "button"/"cartoon", but "TON-based", "(TON)" and the brand forms
// Toncoin/Tonkeeper do count. Persian تون must stand alone (it is a
// substring of unrelated words like تونستن).
const TON_PATTERN =
  /(?:^|[^A-Za-z0-9])TON(?:[^A-Za-z0-9]|$)|\bToncoin\b|\bTonkeeper\b|\bThe Open Network\b|(?:^|\s)تون(?:\s|$|[،؛.!?؟:»«()"'’])/i;

const CRYPTO_PATTERN =
  /\bcrypto|\bblockchain\b|\bwallets?\b|\bEthereum\b|\bSolana\b|\bBNB\b|\bBitcoin\b|\bchain\b|کریپتو|بلاک‌چین|بلاکچین|کیف پول/i;

/**
 * Derives the advertised network from listing text: 'ton' when the
 * text mentions TON/Toncoin/The Open Network/تون, else 'crypto'
 * when it mentions crypto/blockchain/wallet/کریپتو/بلاک‌چین/
 * کیف پول/Ethereum/Solana/BNB/Bitcoin/chain, else 'none'.
 */
export function deriveAppNetwork(input: NetworkTextInput): AppNetwork {
  const text = [
    input.nameFa ?? '',
    input.nameEn ?? '',
    input.shortFa ?? '',
    input.descriptionFa ?? '',
    input.descriptionEn ?? '',
    ...(input.featuresFa ?? []),
    ...(input.featuresAr ?? []),
    ...(input.featuresEn ?? []),
  ].join(' ');
  if (TON_PATTERN.test(text)) return 'ton';
  if (CRYPTO_PATTERN.test(text)) return 'crypto';
  return 'none';
}
