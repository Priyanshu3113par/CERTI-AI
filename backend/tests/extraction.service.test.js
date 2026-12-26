const fs = require('fs');
const os = require('os');
const path = require('path');
const { getEnv } = require('../config/env');
const { parseWithGemini } = require('../services/gemini.service');
const {
    parseCertificateText,
    processCertificateExtraction
} = require('../services/extraction.service');
const excelService = require('../services/excel.service');
const { AppError } = require('../services/validation.service');

describe('extraction & gemini services', () => {
    let tempDir;
    let testEnv;

    beforeEach(() => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'certiai-ext-'));
        testEnv = getEnv({
            uploadDir: path.join(tempDir, 'uploads'),
            downloadDir: path.join(tempDir, 'downloads'),
            excelFilePath: path.join(tempDir, 'downloads', 'certificates.xlsx')
        });
        testEnv.geminiApiKey = '';
    });

    afterEach(() => {
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    test('parseCertificateText preserves regex fallback extraction', () => {
        const sampleOcr = [
            'Certificate of Completion',
            'This is to certify that',
            'Jane Doe',
            'successfully completed the Workshop',
            'Organized by: Google Developer Club',
            'Venue: Bengaluru Institute of Technology',
            'National Level',
            'July 08, 2024'
        ].join('\n');

        const parsed = parseCertificateText(sampleOcr, null);
        expect(parsed.Name_of_Student).toBe('Jane Doe');
        expect(parsed.Activity_Event).toBe('Workshop');
        expect(parsed.Organized_by).toBe('Google Developer Club');
        expect(parsed.Venue).toBe('Bengaluru Institute of Technology');
        expect(parsed.Level).toBe('National');
        expect(parsed.From_Date).toBe('July 08, 2024');
        expect(parsed.Achievement).toBe('Completion');
    });

    test('parseWithGemini handles valid JSON, retries 503, and rejects invalid JSON safely', async () => {
        let calls = 0;
        const retryingHttpClient = {
            post: jest.fn(async () => {
                calls++;
                if (calls === 1) {
                    const err = new Error('Overloaded');
                    err.response = { status: 503, data: { error: { message: 'high demand' } } };
                    throw err;
                }
                return {
                    data: {
                        candidates: [
                            {
                                content: {
                                    parts: [
                                        {
                                            text: '```json\n{"Name_of_Student":"Priya","Activity_Event":"Internship","Organized_by":"Acme Corp","Domain":"IT & Software","Achievement":"Completion"}\n```'
                                        }
                                    ]
                                }
                            }
                        ]
                    }
                };
            })
        };

        const result = await parseWithGemini('raw ocr text', null, {
            apiKey: 'fake-key',
            httpClient: retryingHttpClient,
            baseDelayMs: 1
        });
        expect(calls).toBe(2);
        expect(result.Name_of_Student).toBe('Priya');
        expect(result.Activity_Event).toBe('Internship');

        const badJsonClient = {
            post: jest.fn(async () => ({
                data: { candidates: [{ content: { parts: [{ text: 'not json at all' }] } }] }
            }))
        };

        await expect(
            parseWithGemini('raw ocr text', null, {
                apiKey: 'fake-key',
                httpClient: badJsonClient,
                maxRetries: 0
            })
        ).rejects.toThrow(AppError);
    });

    test('processCertificateExtraction falls back to regex, writes Excel, and blocks duplicates', async () => {
        const pngPath = path.join(tempDir, 'cert.png');
        fs.writeFileSync(
            pngPath,
            Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)])
        );

        const mockOcr = {
            performOCR: jest.fn(async () =>
                [
                    'This is to certify that',
                    'Aarav Sharma',
                    'participated in National Hackathon',
                    'Organized by: Tech University',
                    '12/08/2025'
                ].join('\n')
            )
        };

        const firstResult = await processCertificateExtraction(
            {
                file: {
                    path: pngPath,
                    mimetype: 'image/png',
                    originalname: 'cert.png'
                }
            },
            { env: testEnv, ocrService: mockOcr }
        );

        expect(firstResult.parserUsed).toBe('regex-fallback');
        expect(firstResult.data.Name_of_Student).toBe('Aarav Sharma');

        const rows = await excelService.getAllRecords(testEnv.paths.excelFilePath);
        expect(rows).toHaveLength(1);

        await expect(
            processCertificateExtraction(
                {
                    file: {
                        path: pngPath,
                        mimetype: 'image/png',
                        originalname: 'cert.png'
                    }
                },
                { env: testEnv, ocrService: mockOcr }
            )
        ).rejects.toMatchObject({ statusCode: 409, code: 'DUPLICATE_CERTIFICATE' });
    });
});
