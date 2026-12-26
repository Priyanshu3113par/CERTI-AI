const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../server');
const { getEnv } = require('../config/env');

describe('CertiAI API integration tests', () => {
    let tempDir;
    let testEnv;
    let app;
    let mockOcrService;
    let mockGeminiService;

    beforeEach(() => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'certiai-api-'));
        testEnv = getEnv({
            uploadDir: path.join(tempDir, 'uploads'),
            downloadDir: path.join(tempDir, 'downloads'),
            publicDir: path.resolve(__dirname, '../../public'),
            excelFilePath: path.join(tempDir, 'downloads', 'certificates.xlsx')
        });
        testEnv.geminiApiKey = 'test-gemini-key';

        mockOcrService = {
            performOCR: jest.fn(async () => 'Certificate of Excellence awarded to Rahul Verma for AI Summit')
        };
        mockGeminiService = {
            parseWithGemini: jest.fn(async (_ocrText, driveLink) => ({
                Name_of_Student: 'Rahul Verma',
                Activity_Event: 'AI Summit',
                Details: 'Excellence in AI Summit',
                Organized_by: 'OpenTech Institute',
                From_Date: '2025-05-10',
                To_Date: '2025-05-11',
                Venue: 'Online',
                Level: 'National',
                Google_Drive_Link: driveLink || 'N/A',
                Achievement: 'Excellence',
                Domain: 'IT & Software',
                Proficiency: 'Intermediate'
            }))
        };

        app = createApp({
            env: testEnv,
            envOverrides: {
                uploadDir: testEnv.paths.uploadDir,
                downloadDir: testEnv.paths.downloadDir,
                excelFilePath: testEnv.paths.excelFilePath
            },
            ocrService: mockOcrService,
            geminiService: mockGeminiService
        });
    });

    afterEach(() => {
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    test('GET /api/health returns ok and storageMode', async () => {
        const res = await request(app).get('/api/health');
        expect(res.status).toBe(200);
        expect(res.body.status).toBe('ok');
        expect(res.body).toHaveProperty('storageMode');
    });

    test('GET /api/records returns empty array and /api/download-excel returns 404 initially', async () => {
        const recordsRes = await request(app).get('/api/records');
        expect(recordsRes.status).toBe(200);
        expect(recordsRes.body).toEqual([]);

        const downloadRes = await request(app).get('/api/download-excel');
        expect(downloadRes.status).toBe(404);
    });

    test('POST /api/extract rejects missing input and spoofed image files', async () => {
        const missingRes = await request(app).post('/api/extract').send({});
        expect(missingRes.status).toBe(400);

        const spoofedRes = await request(app)
            .post('/api/extract')
            .attach('image', Buffer.from('not a real png image'), {
                filename: 'spoof.png',
                contentType: 'image/png'
            });
        expect(spoofedRes.status).toBe(400);
        expect(spoofedRes.body.code).toBe('INVALID_FILE_CONTENT');
        expect(fs.readdirSync(testEnv.paths.uploadDir)).toHaveLength(0);
    });

    test('POST /api/extract processes valid PNG, populates /api/records, enables Excel download, and rejects duplicates', async () => {
        const validPngBuffer = Buffer.concat([
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            Buffer.alloc(64, 0xab)
        ]);

        const extractRes = await request(app)
            .post('/api/extract')
            .attach('image', validPngBuffer, {
                filename: 'certificate.png',
                contentType: 'image/png'
            });

        expect(extractRes.status).toBe(200);
        expect(extractRes.body.data.Name_of_Student).toBe('Rahul Verma');
        expect(extractRes.body.rawText).toContain('Rahul Verma');

        const recordsRes = await request(app).get('/api/records');
        expect(recordsRes.status).toBe(200);
        expect(recordsRes.body).toHaveLength(1);
        expect(recordsRes.body[0].Name_of_Student).toBe('Rahul Verma');

        const summaryRes = await request(app).get('/api/analytics/summary');
        expect(summaryRes.status).toBe(200);
        expect(summaryRes.body.totalCertificates).toBe(1);
        expect(summaryRes.body.totalStudents).toBe(1);

        const downloadRes = await request(app).get('/api/download-excel');
        expect(downloadRes.status).toBe(200);

        const dupRes = await request(app)
            .post('/api/extract')
            .attach('image', validPngBuffer, {
                filename: 'certificate.png',
                contentType: 'image/png'
            });
        expect(dupRes.status).toBe(409);
        expect(dupRes.body.duplicate).toBe(true);
    });
});
