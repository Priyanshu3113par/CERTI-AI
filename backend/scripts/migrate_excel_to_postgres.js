const { getEnv } = require('../config/env');
const { initDatabase, closePool } = require('../config/database');
const excelService = require('../services/excel.service');
const { createCertificateRepository } = require('../repositories/certificate.repository');
const { assessExtractionQuality, findDuplicateRecord } = require('../services/validation.service');

async function migrateExcelToPostgres(envOverride) {
    const env = envOverride || getEnv();
    if (!env.databaseUrl) {
        throw new Error('DATABASE_URL must be set to migrate records into PostgreSQL.');
    }

    await initDatabase(env);
    const excelRecords = await excelService.getAllRecords(env.paths.excelFilePath);
    const repo = createCertificateRepository({ env });
    const existingInDb = await repo.listCertificates();

    let migrated = 0;
    let skipped = 0;

    for (const record of excelRecords) {
        const dup = findDuplicateRecord(record, existingInDb);
        if (dup.isDuplicate) {
            skipped++;
            continue;
        }

        const quality = assessExtractionQuality(record, '');
        const saved = await repo.saveCertificateExtraction({
            parsedData: record,
            ocrText: `Migrated from Excel Sl. No. ${record.Sl_No || 'N/A'}: ${record.Name_of_Student} - ${record.Activity_Event} (${record.Organized_by})`,
            parserUsed: 'excel-migration',
            modelName: null,
            promptVersion: 'v1.0.0',
            quality,
            filePath: null,
            fileHash: null,
            latencyMs: 0
        });
        existingInDb.push(saved);
        migrated++;
    }

    return { totalExcelRows: excelRecords.length, migrated, skipped };
}

if (require.main === module) {
    migrateExcelToPostgres()
        .then(async (summary) => {
            console.log('Migration complete:', summary);
            await closePool();
        })
        .catch(async (err) => {
            console.error('Migration failed:', err.message);
            await closePool();
            process.exit(1);
        });
}

module.exports = {
    migrateExcelToPostgres
};
