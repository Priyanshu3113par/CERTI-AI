const axios = require('axios');
const { getEnv } = require('../config/env');
const { AppError, extractJsonObject, validateCertificatePayload } = require('./validation.service');

const MODEL_NAME = 'gemini-flash-latest';
const PROMPT_VERSION = 'v2.0.0';
const GEMINI_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL_NAME}:generateContent`;

function buildExtractionPrompt(ocrText) {
    return `You are a data extractor. Analyze the following unstructured text from a certificate (which may contain messy OCR errors).
Extract the following fields accurately:
- Name_of_Student
- Activity_Event (e.g. Internship, Workshop, Hackathon)
- Details (A short context on what the event was about or reason for the certificate)
- Organized_by (The organization/college strictly conducting it)
- From_Date (Extract starting date if available)
- To_Date (Extract ending date if available)
- Venue (If it is a software/tech course like Cisco, Infosys, IBM, Coursera, or mentions "virtual", strictly output "Online". Otherwise, extract College Name or City)
- Level (e.g. National, International, Institute, Department, State)
- Achievement (e.g. Completion, Participation, Merit, Excellence)
- Domain (The broad field, e.g. IT & Software, Engineering, Soft Skills, Business)
- Proficiency (Beginner, Intermediate, or Advanced based on the course difficulty/context)

If any specific data is completely missing or unclear, strictly return "N/A" for that field.

Return ONLY a valid JSON object with the exact keys described above. Nothing else.

Certificate Raw Text:
${ocrText}`;
}

/**
 * Parse raw OCR certificate text using Google Gemini with retry/backoff and strict JSON validation.
 */
async function parseWithGemini(ocrText, driveLink, options = {}) {
    const env = getEnv();
    const apiKey = options.apiKey || env.geminiApiKey;
    const httpClient = options.httpClient || axios;
    const maxRetries = options.maxRetries ?? 5;
    const baseDelayMs = options.baseDelayMs ?? 1000;

    if (!apiKey) {
        throw new AppError(500, 'GEMINI_API_KEY is not configured.', { code: 'MISSING_GEMINI_KEY' });
    }

    const prompt = buildExtractionPrompt(ocrText);

    try {
        let response;
        let attempt = 0;

        while (attempt <= maxRetries) {
            try {
                response = await httpClient.post(
                    `${GEMINI_ENDPOINT}?key=${encodeURIComponent(apiKey)}`,
                    {
                        contents: [{ parts: [{ text: prompt }] }]
                    },
                    {
                        headers: { 'Content-Type': 'application/json' },
                        timeout: options.timeoutMs || 30000
                    }
                );
                break;
            } catch (err) {
                const msg = err.response?.data?.error?.message || '';
                const status = err.response?.status;
                if (msg.includes('high demand') || status === 503 || status === 429) {
                    if (attempt === maxRetries) throw err;

                    const waitTime = Math.pow(2, attempt + 1) * baseDelayMs;
                    console.log(
                        `Gemini is experiencing high demand (Attempt ${attempt + 1}). Retrying in ${waitTime / 1000}s...`
                    );
                    await new Promise((resolve) => setTimeout(resolve, waitTime));
                    attempt++;
                } else {
                    throw err;
                }
            }
        }

        const responseText = response?.data?.candidates?.[0]?.content?.parts?.[0]?.text;
        const rawJson = extractJsonObject(responseText);
        return validateCertificatePayload(rawJson, driveLink);
    } catch (err) {
        if (err instanceof AppError) {
            throw err;
        }
        const detailedMsg = err.response?.data?.error?.message || err.message;
        throw new Error('AI Parsing failed: ' + detailedMsg);
    }
}

module.exports = {
    MODEL_NAME,
    PROMPT_VERSION,
    GEMINI_ENDPOINT,
    buildExtractionPrompt,
    parseWithGemini
};
