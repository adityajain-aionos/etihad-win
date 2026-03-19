import type { OCRData } from '../types/claim';

const EXTRACTION_PROMPT = `You are a receipt OCR and expense extraction system. Analyze the provided receipt image and return a single JSON object with no markdown or code fences, using exactly these keys:

- merchantName: string (business/vendor name)
- totalAmount: number (grand total as number, e.g. 11.50)
- currency: string (e.g. USD, EUR)
- category: string - one of: transport, meal, accommodation, communication, entertainment, beverage, other
- lineItems: string[] - list of item names or descriptions (e.g. ["Coffee", "Sandwich"]). Use empty array if none visible.
- rawText: string - full extracted text from the receipt in order (for audit and alcohol detection)

Rules:
- If the image is not a receipt or is unreadable, return: {"error":"not_a_receipt"} or {"error":"unreadable"}.
- Infer date from receipt if visible, otherwise use today's date in YYYY-MM-DD; you may add a "date" key.
- For category: prefer "meal" for food/cafe/restaurant, "beverage" only for drinks (watch for alcohol - list it in lineItems as-is), "transport" for taxis/uber/fuel, "accommodation" for hotels.
- Return only valid JSON, no other text.`;

export interface ExtractReceiptResult {
  ocr_data: OCRData;
  confidence: number;
  date?: string;
}

export interface ExtractReceiptError {
  error: string;
  confidence: number;
}

const DEFAULT_CONFIDENCE = 0.85;
const LOW_CONFIDENCE = 0.5;

function isReceiptError(obj: Record<string, unknown>): obj is { error: string } {
  return typeof obj.error === 'string';
}

function parseNumeric(value: unknown): number {
  if (typeof value === 'number' && !Number.isNaN(value)) return value;
  if (typeof value === 'string') {
    const n = parseFloat(value.replace(/[^0-9.-]/g, ''));
    return Number.isNaN(n) ? 0 : n;
  }
  return 0;
}

function parseStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((x) => typeof x === 'string');
  if (typeof value === 'string') return value ? [value] : [];
  return [];
}

function normalizeCategory(cat: unknown): string {
  const s = typeof cat === 'string' ? cat.trim().toLowerCase() : 'other';
  const allowed = ['transport', 'meal', 'accommodation', 'communication', 'entertainment', 'beverage', 'other'];
  return allowed.includes(s) ? s : 'other';
}

export class OCRService {
  private genai: any | null = null;
  private apiKey: string | null = null;

  constructor() {
    const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    this.apiKey = apiKey || null;
  }

  isAvailable(): boolean {
    return this.apiKey !== null;
  }

  private async getClient(): Promise<any | null> {
    if (this.genai) return this.genai;
    if (!this.apiKey) return null;

    // @google/genai is ESM; this project compiles to CJS, so use dynamic import.
    const mod: any = await import('@google/genai');
    const GoogleGenAI = mod.GoogleGenAI;
    this.genai = new GoogleGenAI({ apiKey: this.apiKey });
    return this.genai;
  }

  /**
   * Extract structured receipt data from an image buffer using Google Gemini.
   * Returns OCRData + confidence, or an error result if not a receipt / unreadable / API missing.
   */
  async extractFromImage(
    imageBuffer: Buffer,
    mimeType: string = 'image/jpeg'
  ): Promise<ExtractReceiptResult | ExtractReceiptError> {
    const genai = await this.getClient();
    if (!genai) {
      return { error: 'OCR not configured (missing GEMINI_API_KEY)', confidence: 0 };
    }

    const base64 = imageBuffer.toString('base64');
    const model = process.env.GEMINI_OCR_MODEL || 'gemini-3-flash-preview';

    try {
      const response = await genai.models.generateContent({
        model,
        contents: [
          {
            role: 'user',
            parts: [
              { text: EXTRACTION_PROMPT },
              {
                inlineData: {
                  mimeType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType,
                  data: base64,
                },
              },
            ],
          },
        ],
      });

      const text = response.text?.trim() || '';
      if (!text) {
        return { error: 'No response from OCR', confidence: LOW_CONFIDENCE };
      }

      // Strip markdown code block if present
      let jsonStr = text;
      const codeBlock = /^```(?:json)?\s*([\s\S]*?)```$/m.exec(text);
      if (codeBlock) jsonStr = codeBlock[1].trim();

      const parsed = JSON.parse(jsonStr) as Record<string, unknown>;

      if (isReceiptError(parsed)) {
        return {
          error: parsed.error === 'not_a_receipt' ? 'Image is not a receipt' : 'Receipt could not be read',
          confidence: LOW_CONFIDENCE,
        };
      }

      const totalAmount = parseNumeric(parsed.totalAmount);
      const merchantName = typeof parsed.merchantName === 'string' ? parsed.merchantName.trim() : 'Unknown';
      const rawText = typeof parsed.rawText === 'string' ? parsed.rawText : text;
      const lineItems = parseStringArray(parsed.lineItems);
      const currency = typeof parsed.currency === 'string' ? parsed.currency : 'USD';
      const category = normalizeCategory(parsed.category);

      // Heuristic confidence: high if we have amount and merchant
      let confidence = DEFAULT_CONFIDENCE;
      if (totalAmount <= 0 || !merchantName) confidence = 0.6;
      if (lineItems.length > 0) confidence = Math.min(1, confidence + 0.05);

      const ocr_data: OCRData = {
        merchantName: merchantName || 'Unknown',
        totalAmount,
        currency,
        category,
        lineItems,
        overallConfidence: confidence,
        rawText,
      };

      const result: ExtractReceiptResult = { ocr_data, confidence };
      if (typeof parsed.date === 'string') result.date = parsed.date;
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const cause =
        err instanceof Error && err.cause instanceof Error
          ? err.cause.message
          : err instanceof Error && err.cause
            ? String(err.cause)
            : '';
      console.error('OCR extraction error:', message, cause ? `(cause: ${cause})` : '');
      // "fetch failed" = outbound HTTPS to Google never completed (common on Windows Docker: DNS, proxy, firewall, VPN).
      const userHint =
        message === 'fetch failed' || message.toLowerCase().includes('fetch')
          ? 'Network error reaching Google AI (check Docker DNS, proxy, VPN, firewall).'
          : message;
      return {
        error: message.includes('JSON') ? 'Could not parse receipt data' : userHint,
        confidence: 0,
      };
    }
  }
}

export const ocrService = new OCRService();
