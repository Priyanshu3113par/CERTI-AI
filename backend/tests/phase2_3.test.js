const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../server');
const { getEnv } = require('../config/env');
const { assessExtractionQuality } = require('../services/validation.service');

describe('Phase 2/3/7 quality scoring, review workflow, auth/RBAC & AI proxy', () => {
    let tempDir;
    let testEnv;
    let app;

    beforeEach(() => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'certiai-p3-'));
        testEnv = getEnv({
            uploadDir: path.join(tempDir, 'uploads'),
            downloadDir: path.join(tempDir, 'downloads'),
            publicDir: path.resolve(__dirname, '../../public'),
            excelFilePath: path.join(tempDir, 'downloads', 'certificates.xlsx')
        });
        testEnv.geminiApiKey = 'fake-gemini';

        const mockOcrService = {
            performOCR: jest.fn(async () => 'Certificate awarded to Neha Patel by Coursera for Python Data Science 2025')
        };
        const mockGeminiService = {
            MODEL_NAME: 'gemini-flash-latest',
            PROMPT_VERSION: 'v2.0.0',
            parseWithGemini: jest.fn(async () => ({
                Name_of_Student: 'Neha Patel',
                Activity_Event: 'Course/Certification',
                Details: 'Python Data Science',
                Organized_by: 'Coursera',
                From_Date: '2025',
                To_Date: 'N/A',
                Venue: 'Online',
                Level: 'N/A',
                Google_Drive_Link: 'N/A',
                Achievement: 'Completion',
                Domain: 'IT & Software',
                Proficiency: 'Beginner'
            }))
        };
        const mockHttpClient = {
            post: jest.fn(async (url) => {
                if (url.endsWith('/rag/query')) {
                    return {
                        data: {
                            answer: 'Found 1 certificate for Neha Patel.',
                            abstained: false,
                            citations: [{ certificate_id: 'c1', student_name: 'Neha Patel', match_type: 'exact' }]
                        }
                    };
                }
                return { data: { ok: true } };
            })
        };

        app = createApp({
            env: testEnv,
            envOverrides: {
                uploadDir: testEnv.paths.uploadDir,
                downloadDir: testEnv.paths.downloadDir,
                excelFilePath: testEnv.paths.excelFilePath
            },
            ocrService: mockOcrService,
            geminiService: mockGeminiService,
            httpClient: mockHttpClient
        });
    });

    afterEach(() => {
        delete process.env.AUTH_REQUIRED;
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    test('assessExtractionQuality flags low-confidence or missing student/organizer for review', () => {
        const highQuality = assessExtractionQuality(
            {
                Name_of_Student: 'Neha Patel',
                Activity_Event: 'Workshop',
                Organized_by: 'Coursera',
                From_Date: 'May 2025',
                Details: 'Python Data Science',
                To_Date: 'May 2025',
                Venue: 'Online',
                Level: 'International',
                Achievement: 'Completion',
                Domain: 'IT & Software',
                Proficiency: 'Beginner'
            },
            'Certificate awarded to Neha Patel for Workshop by Coursera on Python Data Science May 2025 Online International Completion'
        );
        expect(highQuality.confidenceScore).toBeGreaterThanOrEqual(0.8);
        expect(highQuality.needsReview).toBe(false);

        const lowQuality = assessExtractionQuality(
            {
                Name_of_Student: 'N/A',
                Activity_Event: 'Event',
                Organized_by: 'N/A',
                From_Date: 'N/A',
                Details: 'N/A',
                To_Date: 'N/A',
                Venue: 'N/A',
                Level: 'N/A',
                Achievement: 'N/A',
                Domain: 'N/A',
                Proficiency: 'N/A'
            },
            'garbled ocr'
        );
        expect(lowQuality.needsReview).toBe(true);
        expect(lowQuality.missingFields).toContain('Name_of_Student');
    });

    test('auth registration, login, and RBAC protect review route when AUTH_REQUIRED=true', async () => {
        process.env.AUTH_REQUIRED = 'true';

        const viewerReg = await request(app).post('/api/auth/register').send({
            email: 'viewer@certiai.local',
            password: 'password123',
            name: 'Viewer User',
            role: 'viewer'
        });
        expect(viewerReg.status).toBe(201);
        expect(viewerReg.body.token).toBeTruthy();

        const reviewerLoginReg = await request(app).post('/api/auth/register').send({
            email: 'reviewer@certiai.local',
            password: 'password123',
            name: 'Reviewer User',
            role: 'reviewer'
        });
        expect(reviewerLoginReg.status).toBe(201);

        const meRes = await request(app)
            .get('/api/auth/me')
            .set('Authorization', `Bearer ${viewerReg.body.token}`);
        expect(meRes.status).toBe(200);
        expect(meRes.body.user.role).toBe('viewer');

        const unauthReview = await request(app).patch('/api/certificates/123/review').send({ status: 'approved' });
        expect(unauthReview.status).toBe(401);

        const forbiddenReview = await request(app)
            .patch('/api/certificates/123/review')
            .set('Authorization', `Bearer ${viewerReg.body.token}`)
            .send({ status: 'approved' });
        expect(forbiddenReview.status).toBe(403);
    });

    test('extract -> jobs monitor -> review approval -> filtered export -> AI query proxy', async () => {
        const pngBuf = Buffer.concat([
            Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            Buffer.alloc(32, 1)
        ]);

        const extractRes = await request(app)
            .post('/api/extract')
            .attach('image', pngBuf, { filename: 'neha.png', contentType: 'image/png' });
        expect(extractRes.status).toBe(200);
        const certId = extractRes.body.data.id;
        expect(certId).toBeTruthy();

        const jobsRes = await request(app).get('/api/jobs');
        expect(jobsRes.status).toBe(200);
        expect(jobsRes.body.length).toBeGreaterThanOrEqual(1);

        const reviewRes = await request(app)
            .patch(`/api/certificates/${certId}/review`)
            .send({ status: 'approved', corrections: { Level: 'International' } });
        expect(reviewRes.status).toBe(200);
        expect(reviewRes.body.data.Level).toBe('International');
        expect(reviewRes.body.data.status).toBe('approved');

        const exportRes = await request(app)
            .post('/api/export/excel')
            .send({ domain: 'IT & Software' });
        expect(exportRes.status).toBe(200);

        const aiRes = await request(app)
            .post('/api/ai/query')
            .send({ question: 'Who completed Python Data Science?' });
        expect(aiRes.status).toBe(200);
        expect(aiRes.body.answer).toContain('Neha Patel');
    });
});
