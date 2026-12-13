import { Injectable } from '@nestjs/common';
import type { Role } from '@prisma/client';
import { randomInt } from 'node:crypto';

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'; // no I l O 0 1

const isWeakPin = (pin: string): boolean => {
  if (/^(\d)\1{5}$/.test(pin)) return true;
  const d = [...pin].map(Number);
  const step = d[1]! - d[0]!;
  return (step === 1 || step === -1) && d.every((x, i) => i === 0 || x - d[i - 1]! === step);
};

@Injectable()
export class CredentialGenerator {
  generate(role: Role): string {
    if (role === 'security') {
      for (;;) {
        const pin = String(randomInt(0, 1_000_000)).padStart(6, '0');
        if (!isWeakPin(pin)) return pin;
      }
    }
    let out = '';
    for (let i = 0; i < 16; i++) out += ALPHABET[randomInt(0, ALPHABET.length)];
    return out;
  }
}
