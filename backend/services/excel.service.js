const fs = require('fs');
const ExcelJS = require('exceljs');
const { getEnv, ensureDirectories } = require('../config/env');

const EXCEL_COLUMNS = [
    { header: 'Sl. No.', key: 'Sl_No', width: 8 },
    { header: 'Name of Student', key: 'Name_of_Student', width: 25 },
    { header: 'Activity / Event', key: 'Activity_Event', width: 20 },
    { header: 'Details', key: 'Details', width: 35 },
    { header: 'Organized by', key: 'Organized_by', width: 25 },
    { header: 'From Date', key: 'From_Date', width: 12 },
    { header: 'To Date', key: 'To_Date', width: 12 },
    { header: 'Venue', key: 'Venue', width: 20 },
    { header: 'Level\n(State/National/International)', key: 'Level', width: 20 },
    { header: '(Google Drive Link)', key: 'Google_Drive_Link', width: 15 },
    { header: 'Achievement', key: 'Achievement', width: 20 },
    { header: 'Domain', key: 'Domain', width: 20 },
    { header: 'Proficiency', key: 'Proficiency', width: 15 }
];

function styleHeaderRow(worksheet) {
    const headerRow = worksheet.getRow(1);
    headerRow.font = { bold: true, name: 'Times New Roman' };
    headerRow.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    headerRow.height = 40;

    headerRow.eachCell({ includeEmpty: true }, (cell) => {
        cell.border = {
            top: { style: 'medium' },
            left: { style: 'medium' },
            bottom: { style: 'medium' },
            right: { style: 'medium' }
        };
    });

    const achievementCell = worksheet.getCell('K1');
    achievementCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF5E35B1' }
    };
    achievementCell.font = { bold: true, color: { argb: 'FFFFFFFF' }, name: 'Times New Roman' };
}

/**
 * Append an extracted certificate record to the Excel workbook, creating it if missing.
 */
async function appendRecord(parsedData, excelPathOverride) {
    const env = getEnv();
    ensureDirectories(env.paths);
    const excelPath = excelPathOverride || env.paths.excelFilePath;

    const workbook = new ExcelJS.Workbook();
    let worksheet;

    if (fs.existsSync(excelPath)) {
        await workbook.xlsx.readFile(excelPath);
        worksheet = workbook.getWorksheet(1);
    } else {
        worksheet = workbook.addWorksheet('Certificates');
        worksheet.columns = EXCEL_COLUMNS;
        styleHeaderRow(worksheet);
    }

    const slNo = worksheet.rowCount;
    const rowArray = [
        slNo,
        parsedData.Name_of_Student,
        parsedData.Activity_Event,
        parsedData.Details,
        parsedData.Organized_by,
        parsedData.From_Date,
        parsedData.To_Date,
        parsedData.Venue,
        parsedData.Level,
        parsedData.Google_Drive_Link,
        parsedData.Achievement,
        parsedData.Domain,
        parsedData.Proficiency
    ];

    const addedRow = worksheet.addRow(rowArray);
    addedRow.height = 35;
    addedRow.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    addedRow.font = { name: 'Times New Roman' };

    addedRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        cell.border = {
            top: { style: 'thin' },
            left: { style: 'medium' },
            bottom: { style: 'thin' },
            right: { style: 'medium' }
        };
        if (colNumber === 10 && cell.value && cell.value !== 'N/A') {
            const linkText = String(cell.value);
            cell.value = { text: linkText, hyperlink: linkText };
            cell.font = { color: { argb: 'FF0000FF' }, underline: true, name: 'Times New Roman' };
        }
    });

    await workbook.xlsx.writeFile(excelPath);
    return { excelPath, slNo };
}

/**
 * Read all certificate records from the Excel workbook.
 */
async function getAllRecords(excelPathOverride) {
    const env = getEnv();
    const excelPath = excelPathOverride || env.paths.excelFilePath;

    if (!fs.existsSync(excelPath)) {
        return [];
    }

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(excelPath);
    const worksheet = workbook.getWorksheet(1);
    if (!worksheet) {
        return [];
    }

    const records = [];
    worksheet.eachRow((row, rowNumber) => {
        if (rowNumber > 1) {
            const rawDriveCell = row.getCell(10).value;
            const driveLink =
                rawDriveCell && typeof rawDriveCell === 'object' ? rawDriveCell.text : rawDriveCell;

            records.push({
                Sl_No: row.getCell(1).value,
                Name_of_Student: row.getCell(2).value,
                Activity_Event: row.getCell(3).value,
                Details: row.getCell(4).value,
                Organized_by: row.getCell(5).value,
                From_Date: row.getCell(6).value,
                To_Date: row.getCell(7).value,
                Venue: row.getCell(8).value,
                Level: row.getCell(9).value,
                Google_Drive_Link: driveLink || 'N/A',
                Achievement: row.getCell(11).value,
                Domain: row.getCell(12).value || 'N/A',
                Proficiency: row.getCell(13).value || 'N/A'
            });
        }
    });

    return records;
}

module.exports = {
    EXCEL_COLUMNS,
    appendRecord,
    getAllRecords
};
