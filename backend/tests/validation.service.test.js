const fs = require('fs');
const os = require('os');
const path = require('path');
const {
    AppError,
    validateFileType,
    detectFileSignature,
    validateFileOnDisk,
    getDriveDownloadUrl,
    extractJsonObject,
    validateCertificatePayload,
    findDuplicateRecord
} = require('../services/validation.service');

describe('validation.service', () => {
    let tempDir;

    beforeEach(() => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'certiai-val-'));
    });

    afterEach(() => {
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    describe('file type and content validation', () => {
        test('accepts valid image and PDF mime/extension pairs', () => {
            expect(validateFileType('image/png', 'cert.png').valid).toBe(true);
            expect(validateFileType('image/jpeg', 'cert.jpg').valid).toBe(true);
            expect(validateFileType('application/pdf', 'cert.pdf').valid).toBe(true);
        });

        test('rejects unsupported file extensions and mismatched mime types', () => {
            expect(validateFileType('text/plain', 'notes.txt').valid).toBe(false);
            expect(validateFileType('image/png', 'cert.pdf').valid).toBe(false);
        });

        test('detects PNG, JPEG, WEBP, and PDF magic bytes', () => {
            const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
            const jpgHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]);
            const pdfHeader = Buffer.from('%PDF-1.7\n');
            const webpHeader = Buffer.from('RIFF\x00\x00\x00\x00WEBP');

            expect(detectFileSignature(pngHeader)).toBe('image/png');
            expect(detectFileSignature(jpgHeader)).toBe('image/jpeg');
            expect(detectFileSignature(pdfHeader)).toBe('application/pdf');
            expect(detectFileSignature(webpHeader)).toBe('image/webp');
            expect(detectFileSignature(Buffer.from('<html>not an image</html>'))).toBeNull();
        });

        test('validateFileOnDisk rejects spoofed PNG content and oversized files', () => {
            const fakePngPath = path.join(tempDir, 'fake.png');
            fs.writeFileSync(fakePngPath, 'not actually a png');
            expect(() =>
                validateFileOnDisk(fakePngPath, {
                    mimetype: 'image/png',
                    originalname: 'fake.png',
                    maxSizeBytes: 1024
                })
            ).toThrow(AppError);

            const validPngPath = path.join(tempDir, 'valid.png');
            const validPngBytes = Buffer.concat([
                Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
                Buffer.alloc(100, 1)
            ]);
            fs.writeFileSync(validPngPath, validPngBytes);

            const meta = validateFileOnDisk(validPngPath, {
                mimetype: 'image/png',
                originalname: 'valid.png',
                maxSizeBytes: 500
            });
            expect(meta.detectedType).toBe('image/png');
            expect(meta.sha256).toHaveLength(64);

            expect(() =>
                validateFileOnDisk(validPngPath, {
                    mimetype: 'image/png',
                    originalname: 'valid.png',
                    maxSizeBytes: 50
                })
            ).toThrow(/exceeds/i);
        });
    });

    describe('Google Drive URL validation', () => {
        test('extracts direct download URL from valid Drive links', () => {
            expect(
                getDriveDownloadUrl('https://drive.google.com/file/d/1AbCdEfGhIjK/view?usp=sharing')
            ).toBe('https://drive.google.com/uc?id=1AbCdEfGhIjK&export=download');

            expect(getDriveDownloadUrl('https://drive.google.com/open?id=XYZ_123')).toBe(
                'https://drive.google.com/uc?id=XYZ_123&export=download'
            );
        });

        test('rejects non-Drive or malformed URLs', () => {
            expect(getDriveDownloadUrl('https://example.com/file/d/123')).toBeNull();
            expect(getDriveDownloadUrl('not-a-url')).toBeNull();
        });
    });

    describe('Gemini JSON extraction & Zod schema validation', () => {
        test('parses fenced JSON and normalizes missing/null fields to N/A', () => {
            const raw = '```json\n{"Name_of_Student": " Alice ", "Activity_Event": "Hackathon", "Organized_by": null}\n```';
            const parsed = extractJsonObject(raw);
            const normalized = validateCertificatePayload(parsed, undefined);

            expect(normalized.Name_of_Student).toBe('Alice');
            expect(normalized.Activity_Event).toBe('Hackathon');
            expect(normalized.Organized_by).toBe('N/A');
            expect(normalized.Google_Drive_Link).toBe('N/A');
            expect(normalized.Domain).toBe('N/A');
        });

        test('throws AppError on malformed JSON or non-object payloads', () => {
            expect(() => extractJsonObject('Sorry, I cannot read this.')).toThrow(AppError);
            expect(() => extractJsonObject('["a", "b"]')).toThrow(AppError);
            expect(() =>
                validateCertificatePayload({
                    Name_of_Student: 'N/A',
                    Activity_Event: 'N/A',
                    Details: 'N/A',
                    Organized_by: 'N/A'
                })
            ).toThrow(AppError);
        });
    });

    describe('duplicate detection', () => {
        const existing = [
            {
                Name_of_Student: 'Umesh Kumar',
                Activity_Event: 'Hackathon',
                Organized_by: 'IEEE',
                From_Date: 'July 08, 2024',
                To_Date: 'July 10, 2024',
                Achievement: 'Winner',
                Google_Drive_Link: 'https://drive.google.com/file/d/abc123/view'
            }
        ];

        test('detects duplicate by matching Google Drive link', () => {
            const res = findDuplicateRecord(
                {
                    Name_of_Student: 'Different Name',
                    Activity_Event: 'Workshop',
                    Organized_by: 'ACM',
                    Google_Drive_Link: 'https://drive.google.com/file/d/abc123/view'
                },
                existing
            );
            expect(res.isDuplicate).toBe(true);
            expect(res.matchReason).toMatch(/Drive link/i);
        });

        test('detects duplicate by normalized student/event/organizer/date/achievement', () => {
            const res = findDuplicateRecord(
                {
                    Name_of_Student: '  umesh kumar ',
                    Activity_Event: 'hackathon',
                    Organized_by: 'ieee',
                    From_Date: 'July 08, 2024',
                    To_Date: 'July 10, 2024',
                    Achievement: 'winner',
                    Google_Drive_Link: 'N/A'
                },
                existing
            );
            expect(res.isDuplicate).toBe(true);
        });

        test('allows distinct certificates for the same student', () => {
            const res = findDuplicateRecord(
                {
                    Name_of_Student: 'Umesh Kumar',
                    Activity_Event: 'Workshop',
                    Organized_by: 'ACM',
                    From_Date: 'August 01, 2024',
                    To_Date: 'August 01, 2024',
                    Achievement: 'Completion',
                    Google_Drive_Link: 'N/A'
                },
                existing
            );
            expect(res.isDuplicate).toBe(false);
        });
    });
});
