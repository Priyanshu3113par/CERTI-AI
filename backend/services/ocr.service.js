const fs = require('fs');
const axios = require('axios');
const FormData = require('form-data');
const { getEnv } = require('../config/env');

/**
 * Perform OCR on a local certificate image or PDF using the OCR.Space API.
 */
async function performOCR(filePath, options = {}) {
    const env = getEnv();
    const apiKey = options.apiKey || env.ocrSpaceApiKey || 'helloworld';
    const httpClient = options.httpClient || axios;

    try {
        const data = new FormData();
        data.append('file', fs.createReadStream(filePath));
        data.append('apikey', apiKey);
        data.append('filetype', 'Auto');

        const response = await httpClient.post('https://api.ocr.space/parse/image', data, {
            headers: {
                ...data.getHeaders()
            },
            timeout: options.timeoutMs || 30000
        });

        if (response.data?.IsErroredOnProcessing) {
            const errMsg = Array.isArray(response.data.ErrorMessage)
                ? response.data.ErrorMessage.join('; ')
                : response.data.ErrorMessage;
            throw new Error('OCR API Error: ' + errMsg);
        }

        if (response.data?.ParsedResults && response.data.ParsedResults.length > 0) {
            return response.data.ParsedResults[0].ParsedText || '';
        }

        return '';
    } catch (err) {
        const detail = err.response?.data?.ErrorMessage || err.message;
        throw new Error('OCR Failed: ' + detail);
    }
}

module.exports = {
    performOCR
};
