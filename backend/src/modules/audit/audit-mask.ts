import { maskContactText } from '../../common';

/** Rule 16: email- and phone-like text becomes [masked]. Never rejects. */
export const maskPii = (text: string): string => maskContactText(text);
