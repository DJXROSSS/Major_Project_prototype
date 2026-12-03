const { Router } = require("express");
const multer = require("multer");
const XLSX = require("xlsx");
const { pool, withTransaction, writeAuditLog } = require("../../../config/db");
const { recomputeAndSyncStudentReadiness, recomputeAndSyncStudentReadinessForStudents } = require("../../../utils/student-metrics");
const { requireAuth, requireRole } = require("../../../middleware/auth.middleware");
const { createImportPerformance } = require("../../../utils/import-performance");

const router = Router();
/**
 * Normalize stored trainer identifiers to strings, treating non-arrays as empty.
 */
const trainerIdsOf = (value) => Array.isArray(value) ? value.map(String) : [];
const MAX_IMPORT_ROWS = 5000;
const MAX_IMPORT_COLUMNS = 100;
const IMPORT_WRITE_BATCH_SIZE = 500;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 8 } }); // Cap each spreadsheet upload at 5 MB, with one file and eight form fields.

router.get("/assessments", requireAuth, requireRole(["admin", "trainer"]), async (req, res, next) => {
  try {
    const { q, type, batchId, month, page = "1", pageSize = "10" } = req.query;
    const conditions = ["ib.import_status = 'CONFIRMED'"];
    const params = [];

    if (q) {
      params.push(`%${q}%`);
      conditions.push(`ib.event_title ILIKE $${params.length}`);
    }
    if (type) {
      params.push(type === "mock-interview" ? "MOCK_INTERVIEW" : "EXAM");
      conditions.push(`ib.event_type = $${params.length}::event_type`);
    }
    if (batchId) {
      params.push(batchId);
      conditions.push(`CAST(ib.academic_batch_id AS TEXT) = $${params.length}`);
    }
    if (month) {
      params.push(`${month}%`);
      conditions.push(`TO_CHAR(ib.event_date, 'YYYY-MM') LIKE $${params.length}`);
    }

    const p = Math.max(1, parseInt(page, 10));
    const ps = Math.max(1, parseInt(pageSize, 10));

    const { rows } = await pool.query(
      `SELECT ib.*, COALESCE(ab.name, 'Unassigned') AS batch_name,
       COALESCE(u.full_name, 'Trainer') AS uploader_name,
       COUNT(er.record_id)::int AS evaluated_count,
       COALESCE(ROUND(AVG(er.overall_score_pct), 2), 0) AS average_score,
       COUNT(*) OVER() AS total_count
       FROM import_batches ib
       LEFT JOIN users u 
         ON u.user_id = ib.uploaded_by
       LEFT JOIN academic_batches ab
         ON ab.academic_batch_id = ib.academic_batch_id
       LEFT JOIN evaluation_records er 
         ON er.batch_id = ib.batch_id
       WHERE ${conditions.join(" AND ")}
       GROUP BY ib.batch_id, u.full_name, ab.name
       ORDER BY ib.event_date DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, ps, (p - 1) * ps]
    );

    res.json({
      items: rows.map((r) => ({
        id: String(r.batch_id),
        name: r.event_title,
        type: r.event_type === "MOCK_INTERVIEW" ? "mock-interview" : "exam",
        batchId: r.academic_batch_id ? String(r.academic_batch_id) : "default",
        batch: r.batch_name,
        date: new Date(r.event_date).toISOString().slice(0, 10),
        uploadedBy: { id: String(r.uploaded_by || ""), name: r.uploader_name },
        reviewed: Boolean(r.reviewed),
        canRollback: req.user.role === "admin" || String(r.uploaded_by) === String(req.user.id),
        sourceId: String(r.batch_id),
        evaluatedCount: Number(r.evaluated_count),
        averageScore: Number(r.average_score),
      })),
      page: p,
      pageSize: ps,
      total: rows.length ? Number(rows[0].total_count) : 0,
    });
  } catch (err) {
    next(err);
  }
});

router.get("/assessments/:assessmentId", requireAuth, requireRole(["admin", "trainer"]), async (req, res, next) => {
  try {
    const batchRes = await pool.query(
      `SELECT ib.*, COALESCE(ab.name, 'Unassigned') AS batch_name,
       COALESCE(u.full_name, 'Trainer') AS uploader_name
       FROM import_batches ib
       LEFT JOIN users u 
         ON u.user_id = ib.uploaded_by
       LEFT JOIN academic_batches ab 
         ON ab.academic_batch_id = ib.academic_batch_id
       WHERE ib.batch_id = $1`,
      [req.params.assessmentId]
    );

    if (!batchRes.rows.length) {
      return res.status(404).json({ error: { code: "NOT_FOUND", message: "Assessment not found" } });
    }

    const r = batchRes.rows[0];
    const resultsRes = await pool.query(
      `SELECT er.student_id, s.full_name AS student_name, s.roll_no,
       er.marks_obtained, er.max_marks, er.overall_score_pct
       FROM evaluation_records er
       JOIN students s 
         ON s.student_id = er.student_id
       WHERE er.batch_id = $1
       ORDER BY er.overall_score_pct DESC, s.full_name ASC`,
      [r.batch_id]
    );

    res.json({
      id: String(r.batch_id),
      name: r.event_title,
      type: r.event_type === "MOCK_INTERVIEW" ? "mock-interview" : "exam",
      batchId: r.academic_batch_id ? String(r.academic_batch_id) : "default",
      batch: r.batch_name,
      date: new Date(r.event_date).toISOString().slice(0, 10),
      uploadedBy: { id: String(r.uploaded_by || ""), name: r.uploader_name },
      reviewed: Boolean(r.reviewed),
      canRollback: r.import_status === "CONFIRMED" && (req.user.role === "admin" || String(r.uploaded_by) === String(req.user.id)),
      sourceId: String(r.batch_id),
      results: resultsRes.rows.map((er) => ({
        studentId: String(er.student_id),
        studentName: er.student_name,
        rollNumber: er.roll_no,
        marks: Number(er.marks_obtained),
        maxMarks: Number(er.max_marks),
        percentage: Number(er.overall_score_pct),
      })),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Roll back an imported assessment and recalculate affected student readiness.
 * Trainers may only roll back assessments they uploaded.
 */
router.post("/assessments/:assessmentId/rollback", requireAuth, requireRole(["admin", "trainer"]), async (req, res, next) => {
  try {
    await withTransaction(async (client) => {
      const { rows } = await client.query(
        `SELECT * FROM import_batches WHERE batch_id = $1 FOR UPDATE`,
        [req.params.assessmentId]
      );
      const assessment = rows[0];
      const fail = (statusCode, message) => { const error = new Error(message); error.statusCode = statusCode; throw error; };
      if (!assessment) fail(404, "Assessment not found");
      if (req.user.role !== "admin" && String(assessment.uploaded_by) !== String(req.user.id)) {
        fail(403, "You can only roll back assessments you uploaded");
      }
      if (assessment.import_status !== "CONFIRMED") fail(409, "Assessment is no longer imported");

      const affected = await client.query(
        `SELECT DISTINCT student_id FROM evaluation_records WHERE batch_id = $1 ORDER BY student_id`,
        [assessment.batch_id]
      );
      // Ratings are child evaluation records and cascade-delete here; the affected IDs collected above are recomputed below.
      await client.query(`DELETE FROM evaluation_records WHERE batch_id = $1`, [assessment.batch_id]);
      await client.query(
        `UPDATE import_student_reviews SET status = 'REJECTED', reviewed_by = $2,
         reviewed_at = CURRENT_TIMESTAMP, rejection_reason = 'Assessment rolled back'
         WHERE import_batch_id = $1 AND status = 'PENDING'`,
        [assessment.batch_id, req.user.id]
      );
      await client.query(
        `UPDATE import_batches SET import_status = 'PREVIEW', reviewed = FALSE, total_rows_processed = 0
         WHERE batch_id = $1`, [assessment.batch_id]
      );
      for (const row of affected.rows) await recomputeAndSyncStudentReadiness(client, row.student_id);
      await client.query(
        `INSERT INTO audit_logs (actor_id, actor_name, module, action, status)
         VALUES ($1, $2, 'Assessments', $3, 'warning')`,
        [req.user.id, req.user.name, `Rolled back assessment ${assessment.batch_id}: ${assessment.event_title}`]
      );
    });
    res.json({ id: req.params.assessmentId, rolledBack: true });
  } catch (err) { next(err); }
});

/**
 * Update the review flag for a confirmed assessment and record the change.
 */
router.patch("/assessments/:assessmentId", requireAuth, requireRole(["admin", "trainer"]), async (req, res, next) => {
  try {
    const { reviewed } = req.body;
    const updated = await pool.query(`UPDATE import_batches SET reviewed = $1 WHERE batch_id = $2 AND import_status = 'CONFIRMED' RETURNING batch_id`, [
      Boolean(reviewed),
      req.params.assessmentId,
    ]);
    if (!updated.rows.length) return res.status(409).json({ error: { code: "CONFLICT", message: "Assessment is no longer imported" } });
    await writeAuditLog(req.user.id, req.user.name, "Assessments", `Marked assessment ${req.params.assessmentId} reviewed=${reviewed}`);
    res.json({ id: req.params.assessmentId, reviewed: Boolean(reviewed) });
  } catch (err) {
    next(err);
  }
});

/**
 * Parse and validate an uploaded assessment spreadsheet for preview.
 * Trainers can only import into their assigned active batches.
 */
router.post("/assessment-imports/preview", requireAuth, requireRole(["admin", "trainer"]), upload.single("file"), async (req, res, next) => {
  const performance = createImportPerformance("assessment-preview", req.requestId);
  try {
    if (!req.file) {
      return res.status(400).json({
        error: { code: "VALIDATION_ERROR", message: "Spreadsheet file is required" },
      });
    }

    const { name, type, batchId, date } = req.body;
    if (batchId) {
      const batch = await pool.query(
        `SELECT trainer_ids FROM academic_batches WHERE academic_batch_id::text=$1 AND status='active'`,
        [String(batchId)]
      );
      if (!batch.rows.length) return res.status(400).json({ error: { code: "INVALID_BATCH", message: "Select an existing active batch" } });
      if (req.user.role === "trainer" && !trainerIdsOf(batch.rows[0].trainer_ids).includes(String(req.user.id))) {
        return res.status(403).json({ error: { code: "FORBIDDEN", message: "You can only create assessments for assigned batches" } });
      }
    }
    const workbook = await performance.measure("fileParsingMs", () => XLSX.read(req.file.buffer, { type: "buffer", raw: true, sheetRows: MAX_IMPORT_ROWS + 2 }));
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    if (!sheet) return res.status(422).json({ error: { code: "EMPTY_SHEET", message: "Spreadsheet has no worksheets" } });
    if (sheet["!fullref"] && XLSX.utils.decode_range(sheet["!fullref"]).e.r > MAX_IMPORT_ROWS)
      return res.status(422).json({ error: { code: "IMPORT_TOO_LARGE", message: `Maximum ${MAX_IMPORT_ROWS} rows per assessment import` } });
    const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", blankrows: false });

    if (matrix.length < 2) {
      return res.status(422).json({
        error: { code: "EMPTY_SHEET", message: "Spreadsheet must contain headers and at least one row" },
      });
    }

    const headers = matrix[0].map((h) => String(h).trim());
    const dataRows = matrix.slice(1).filter((r) => r.some((cell) => String(cell).trim() !== ""));
    if (headers.length > MAX_IMPORT_COLUMNS)
      return res.status(422).json({ error: { code: "IMPORT_TOO_WIDE", message: `Maximum ${MAX_IMPORT_COLUMNS} columns per assessment import` } });
    if (dataRows.length > MAX_IMPORT_ROWS)
      return res.status(422).json({ error: { code: "IMPORT_TOO_LARGE", message: `Maximum ${MAX_IMPORT_ROWS} rows per assessment import` } });
    const dbEventType = type === "mock-interview" ? "MOCK_INTERVIEW" : "EXAM";

    const { rows } = await performance.measure("previewPersistenceMs", () => pool.query(
      `INSERT INTO import_batches
       (uploaded_by, academic_batch_id, event_type, event_title, event_date, original_filename,
        headers, raw_preview_rows, column_mapping_config, total_rows_processed, import_status)
       VALUES ($1, $2, $3::event_type, $4, $5, $6, $7, $8, '{}'::jsonb, $9, 'PREVIEW')
       RETURNING batch_id`,
      [
        req.user.id,
        batchId && !isNaN(Number(batchId)) ? Number(batchId) : null,
        dbEventType,
        name || req.file.originalname,
        date || new Date().toISOString().slice(0, 10),
        req.file.originalname,
        JSON.stringify(headers),
        JSON.stringify(dataRows),
        dataRows.length,
      ]
    ));

    performance.log({ rows: dataRows.length, columns: headers.length });

    res.status(201).json({
      importId: String(rows[0].batch_id),
      fileName: req.file.originalname,
      rowCount: dataRows.length,
      columnCount: headers.length,
      headers,
      sampleRows: dataRows.slice(0, 5),
      issues: [],
    });
  } catch (err) {
    next(err);
  }
});

router.post("/assessment-imports/:importId/confirm", requireAuth, requireRole(["admin", "trainer"]), async (req, res, next) => {
  const performance = createImportPerformance("assessment-confirm", req.requestId);
  try {
    const { rollNumberColumn, skillColumns } = req.body;
    const batchRes = await pool.query(`SELECT * FROM import_batches WHERE batch_id = $1`, [
      req.params.importId,
    ]);

    if (!batchRes.rows.length) {
      return res.status(404).json({ error: { code: "NOT_FOUND", message: "Import session not found" } });
    }

    const imp = batchRes.rows[0];
    if (req.user.role !== 'admin' && String(imp.uploaded_by) !== String(req.user.id)) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You can only confirm assessments you uploaded' } });
    }
    const headers = imp.headers;
    if (!Number.isInteger(rollNumberColumn) || rollNumberColumn < 0 || rollNumberColumn >= headers.length ||
        !Array.isArray(skillColumns) || !skillColumns.length || skillColumns.some(column => !column ||
          !Number.isInteger(column.columnIndex) || !Number.isFinite(column.maxMarks) || column.maxMarks <= 0)) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Choose a roll-number column and valid skill columns with positive maximum marks' } });
    }
    const dataRows = imp.raw_preview_rows;

    const skillRes = await performance.measure("databaseLookupMs", () => pool.query(
      `SELECT skill_id, skill_code, parameter_type, is_active
       FROM skill_taxonomy WHERE deleted_at IS NULL`
    ));
    const skillLookup = new Map();
    for (const s of skillRes.rows) {
      skillLookup.set(String(s.skill_id), s);
      skillLookup.set(String(s.skill_code), s);
    }

    const issues = [];
    for (const sc of skillColumns) {
      const meta = skillLookup.get(String(sc.skillId));
      if (!meta || !meta.is_active || meta.parameter_type !== "numeric") {
        issues.push({ row: 0, field: sc.skillId, message: `Skill '${sc.skillId}' is invalid or inactive` });
      }
      if (sc.columnIndex < 0 || sc.columnIndex >= headers.length) {
        issues.push({ row: 0, field: String(sc.columnIndex), message: `Column index ${sc.columnIndex} out of bounds` });
      }
    }

    if (issues.length) {
      return res.status(422).json({ error: { code: 'IMPORT_VALIDATION_FAILED', message: 'Spreadsheet contains validation errors', details: issues } });
    }
    const studentRes = await performance.measure("studentLookupMs", () => pool.query(`SELECT student_id, roll_no FROM students`));
    const rollMap = new Map();
    for (const s of studentRes.rows) {
      rollMap.set(String(s.roll_no).toUpperCase(), Number(s.student_id));
    }

    const seenRolls = new Set();
    const validatedRows = [];
    const pendingReviews = [];

    dataRows.forEach((row, idx) => {
      const rowNum = idx + 2;
      const roll = String(row[rollNumberColumn] || "").trim().toUpperCase();
      const rawObj = {};
      headers.forEach((h, i) => (rawObj[h] = row[i]));

      if (!roll) {
        issues.push({ row: rowNum, field: "rollNumber", message: "Missing roll number" });
        return;
      }
      if (seenRolls.has(roll)) {
        issues.push({ row: rowNum, field: "rollNumber", message: `Duplicate roll number ${roll}` });
        return;
      }
      seenRolls.add(roll);

      const studentId = rollMap.get(roll);
      if (!studentId) {
        pendingReviews.push({ rowNum, roll, rawObj });
        return;
      }

      let totalMarks = 0;
      let totalMax = 0;
      const perSkill = [];

      for (const sc of skillColumns) {
        const rawVal = Number(row[sc.columnIndex]);
        const meta = skillLookup.get(String(sc.skillId));
        if (isNaN(rawVal) || rawVal < 0 || rawVal > sc.maxMarks) {
          issues.push({
            row: rowNum,
            field: headers[sc.columnIndex] || String(sc.columnIndex),
            message: `Score '${row[sc.columnIndex]}' must be between 0 and ${sc.maxMarks}`,
          });
          continue;
        }
        totalMarks += rawVal;
        totalMax += sc.maxMarks;
        perSkill.push({
          skillId: Number(meta.skill_id),
          marks: rawVal,
          maxMarks: sc.maxMarks,
          pct: Number(((rawVal / sc.maxMarks) * 100).toFixed(2)),
        });
      }

      validatedRows.push({
        studentId,
        rawObj,
        totalMarks,
        totalMax,
        overallPct: totalMax > 0 ? Number(((totalMarks / totalMax) * 100).toFixed(2)) : 0,
        perSkill,
      });
    });

    if (issues.length > 0) {
      await pool.query(`UPDATE import_batches SET validation_issues = $1 WHERE batch_id = $2`, [
        JSON.stringify(issues),
        imp.batch_id,
      ]);
      return res.status(422).json({
        error: {
          code: "IMPORT_VALIDATION_FAILED",
          message: "Spreadsheet contains validation errors",
          details: issues,
        },
      });
    }

    await performance.measure("databaseInsertionAndCommitMs", () => withTransaction(async (client) => {
      const locked = await client.query(`SELECT import_status FROM import_batches WHERE batch_id = $1 FOR UPDATE`, [imp.batch_id]);
      if (locked.rows[0]?.import_status !== "PREVIEW") {
        const error = new Error("Import has already been confirmed");
        error.statusCode = 409;
        throw error;
      }
      await client.query(
        `UPDATE import_batches
         SET column_mapping_config = $1, import_status = 'CONFIRMED', total_rows_processed = $2
         WHERE batch_id = $3`,
        [JSON.stringify({ rollNumberColumn, skillColumns }), validatedRows.length, imp.batch_id]
      );

      for (let offset = 0; offset < pendingReviews.length; offset += IMPORT_WRITE_BATCH_SIZE) {
        const reviews = pendingReviews.slice(offset, offset + IMPORT_WRITE_BATCH_SIZE);
        await client.query(
          `INSERT INTO import_student_reviews (import_batch_id, row_number, roll_no, raw_row, requested_by, status)
           SELECT $1, row_number, roll_no, raw_row, $2, 'PENDING'
           FROM jsonb_to_recordset($3::jsonb) AS r(row_number integer, roll_no text, raw_row jsonb)
           ON CONFLICT (import_batch_id, roll_no) DO UPDATE
           SET row_number = EXCLUDED.row_number, raw_row = EXCLUDED.raw_row
           WHERE import_student_reviews.status = 'PENDING'`,
          [imp.batch_id, req.user.id, JSON.stringify(reviews.map((r) => ({ row_number: r.rowNum, roll_no: r.roll, raw_row: r.rawObj })))]
        );
      }

      for (let offset = 0; offset < validatedRows.length; offset += IMPORT_WRITE_BATCH_SIZE) {
        const values = validatedRows.slice(offset, offset + IMPORT_WRITE_BATCH_SIZE).map((row) => ({
          student_id: row.studentId, marks_obtained: row.totalMarks, max_marks: row.totalMax,
          overall_score_pct: row.overallPct, raw_excel_row: row.rawObj,
          skills: row.perSkill.map((skill) => ({
            skill_id: skill.skillId, marks: skill.marks, max_marks: skill.maxMarks, pct: skill.pct,
          })),
        }));
        await client.query(
          `WITH input AS (
             SELECT * FROM jsonb_to_recordset($3::jsonb) AS r(
               student_id bigint, marks_obtained numeric, max_marks numeric,
               overall_score_pct numeric, raw_excel_row jsonb, skills jsonb)
           ), inserted AS (
             INSERT INTO evaluation_records (batch_id, student_id, trainer_id, marks_obtained, max_marks, overall_score_pct, raw_excel_row)
             SELECT $1, student_id, $2, marks_obtained, max_marks, overall_score_pct, raw_excel_row FROM input
             RETURNING record_id, student_id
           )
           INSERT INTO skill_ratings (student_id, skill_id, marks_obtained, max_marks, score_percentage, source_type, source_id)
           SELECT i.student_id, skill.skill_id, skill.marks, skill.max_marks, skill.pct, $4::event_type, inserted.record_id
           FROM input i
           JOIN inserted ON inserted.student_id = i.student_id
           CROSS JOIN LATERAL jsonb_to_recordset(i.skills) AS skill(skill_id bigint, marks numeric, max_marks numeric, pct numeric)`,
          [imp.batch_id, req.user.id, JSON.stringify(values), imp.event_type]
        );
      }
      await recomputeAndSyncStudentReadinessForStudents(client, validatedRows.map((row) => row.studentId));
    }));

    await writeAuditLog(
      req.user.id,
      req.user.name,
      "Assessments",
      `Confirmed import ${imp.event_title} (${validatedRows.length} rows)`,
      "success"
    );
    performance.log({ rows: dataRows.length, imported: validatedRows.length, pendingReviews: pendingReviews.length });

    res.status(201).json({
      id: String(imp.batch_id),
      name: imp.event_title,
      type: imp.event_type === "MOCK_INTERVIEW" ? "mock-interview" : "exam",
      batchId: imp.academic_batch_id ? String(imp.academic_batch_id) : "default",
      date: new Date(imp.event_date).toISOString().slice(0, 10),
      uploadedBy: { id: String(req.user.id), name: req.user.name },
      reviewed: false,
      sourceId: String(imp.batch_id),
      results: validatedRows.map((vr) => ({
        studentId: String(vr.studentId),
        marks: vr.totalMarks,
        maxMarks: vr.totalMax,
        percentage: vr.overallPct,
      })),
      pendingReviews: pendingReviews.map((review) => ({
        row: review.rowNum,
        rollNumber: review.roll,
      })),
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
