import { Injectable } from '@nestjs/common';
import QRCode from 'qrcode';
import { QR_PREFIX, encodeQrPayload } from '../../../common';

@Injectable()
export class QrService {
  encodePayload(token: string): string {
    return encodeQrPayload(token);
  }

  /** R41: PNG 360×360, error correction M, quiet zone 4 modules, black on white. */
  renderPng(token: string): Promise<Buffer> {
    return QRCode.toBuffer(this.encodePayload(token), { type: 'png', width: 360, margin: 4, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } });
  }

  static readonly PREFIX = QR_PREFIX;
}
