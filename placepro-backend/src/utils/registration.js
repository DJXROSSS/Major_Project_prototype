const bcrypt = require("bcryptjs");
const { withTransaction } = require("../config/db");
const REGISTRATION_PASSWORD_COST = 12;
// Imported accounts carry this sentinel; auth.controller.js accepts the stored mobile number only
// for the required first-login password change, then replaces the sentinel with a password hash.
const MOBILE_FIRST_LOGIN = "!mobile-first-login";

/**


 * Throw a registration error with an HTTP status for the caller.


 */
function invalid(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  throw error;
}
/**
 * Normalize supported Indian number prefixes and validate the ten-digit mobile number.
 */
function normalizeMobile(value) {
  if (typeof value !== "string") invalid("Mobile number is required");
  let phone = value.replace(/[\s()-]/g, "");
  if (phone.startsWith("+91")) phone = phone.slice(3);
  else if (/^91\d{10}$/.test(phone)) phone = phone.slice(2);
  else if (/^0\d{10}$/.test(phone)) phone = phone.slice(1);
  if (!/^[6-9]\d{9}$/.test(phone))
    invalid("Enter a valid 10-digit Indian mobile number");
  return phone;
}
/**
 * Check whether a value is a positive PostgreSQL bigint identifier.
 */
function positiveId(value) {
  return (
    ["string", "number"].includes(typeof value) &&
    /^[1-9]\d*$/.test(String(value)) &&
    BigInt(value) <= 9223372036854775807n
  );
}

/**


 * Find a student by roll number or email and reject conflicting identity details.


 */
async function findStudentByIdentity(
  client,
  { rollNumber, name, email, academicBatchId },
  { lock = true } = {},
) {
  const roll =
    typeof rollNumber === "string" ? rollNumber.trim().toUpperCase() : "";
  if (!roll || roll.length > 50)
    invalid("Roll number is required (maximum 50 characters)");
  if (typeof name !== "string" || !name.trim() || name.trim().length > 100)
    invalid("Full name is required (maximum 100 characters)");
  if (
    typeof email !== "string" ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
    email.trim().length > 120
  )
    invalid("Enter a valid email address");
  const { rows } = await client.query(
    `SELECT * FROM students WHERE upper(btrim(roll_no))=$1 OR lower(btrim(email))=$2 ${lock ? "FOR UPDATE" : ""}`,
    [roll, email.trim().toLowerCase()],
  );
  if (!rows.length) return null;
  const student = rows[0];
  if (
    rows.length !== 1 ||
    student.roll_no.trim().toUpperCase() !== roll ||
    student.email.trim().toLowerCase() !== email.trim().toLowerCase() ||
    student.full_name.trim().toLowerCase() !== name.trim().toLowerCase()
  ) {
    invalid(
      "Existing student identity does not match. Use the existing name, roll number and email",
      409,
    );
  }
  if (
    academicBatchId &&
    student.academic_batch_id &&
    String(student.academic_batch_id) !== String(academicBatchId)
  ) {
    invalid("Existing student belongs to a different academic batch", 409);
  }
  return student;
}

/**


 * Insert login accounts in bulk and return their identifiers and emails.


 */
async function insertRegistrationUsers(client, accounts, role) {
  const { rows } = await client.query(
    `INSERT INTO users (full_name,email,mobile_number,password_hash,role,title,must_change_password)
     SELECT name,email,mobile,password_hash,$2::user_role,$3,TRUE
     FROM jsonb_to_recordset($1::jsonb) AS input(name text,email text,mobile text,password_hash text)
     RETURNING user_id,email`,
    [JSON.stringify(accounts), role, role === "STUDENT" ? "Student" : "Trainer"],
  );
  if (rows.length !== accounts.length) invalid("A login account could not be created");
  return rows;
}

/**


 * Record a registration audit entry for each newly created account.


 */
async function writeRegistrationAudits(client, actor, role, users) {
  await client.query(
    `INSERT INTO audit_logs (actor_id,actor_name,module,action,status)
     SELECT $1,$2,'Users','Registered ' || $3 || ' account ' || id,'success'
     FROM unnest($4::bigint[]) AS accounts(id)`,
    [actor.id, actor.name, role.toLowerCase(), users.map((user) => user.user_id)],
  );
}

/**


 * Create student logins and link or create their student records.


 */
// The caller validates identities and holds the applicable batch/student locks.
// A failed write must roll back both the users and student changes together.
async function insertStudentAccounts(client, accounts, batch, actor) {
  const users = await insertRegistrationUsers(client, accounts, "STUDENT");
  const userIds = new Map(users.map((user) => [user.email, user.user_id]));
  const students = accounts.map(({ email, name, roll, section, cgpa, studentId }) => ({
    email, name, roll, section, cgpa, student_id: studentId, user_id: userIds.get(email),
  }));
  const linked = students.filter((student) => student.student_id != null);
  const created = students.filter((student) => student.student_id == null);
  const studentIds = new Map();
  if (linked.length) {
    // Linking leaves the existing student's scores, section, and assessments intact.
    const { rows } = await client.query(
      `UPDATE students AS s SET user_id=input.user_id,
         academic_batch_id=COALESCE(s.academic_batch_id,$2), batch=$3
       FROM jsonb_to_recordset($1::jsonb) AS input(student_id bigint,user_id bigint)
       WHERE s.student_id=input.student_id AND s.user_id IS NULL
       RETURNING s.user_id,s.student_id`,
      [JSON.stringify(linked), batch.academic_batch_id, batch.name],
    );
    if (rows.length !== linked.length) invalid("An existing student could not be linked", 409);
    for (const row of rows) studentIds.set(row.user_id, row.student_id);
  }
  if (created.length) {
    const { rows } = await client.query(
      `INSERT INTO students (user_id,academic_batch_id,roll_no,full_name,email,batch,branch,section,cgpa)
       SELECT user_id,$2,roll,name,email,$3,$4,section,cgpa
       FROM jsonb_to_recordset($1::jsonb) AS input(user_id bigint,roll text,name text,email text,section text,cgpa numeric)
       RETURNING user_id,student_id`,
      [JSON.stringify(created), batch.academic_batch_id, batch.name, batch.department],
    );
    if (rows.length !== created.length) invalid("A student record could not be created");
    for (const row of rows) studentIds.set(row.user_id, row.student_id);
  }
  await writeRegistrationAudits(client, actor, "STUDENT", users);
  return new Map(users.map((user) => [user.email, {
    userId: String(user.user_id),
    studentId: String(studentIds.get(user.user_id)),
  }]));
}

/**


 * Validate and optionally register a student or trainer within a transaction.


 */
async function registerAccount(body, role, actor, options = {}) {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!name || name.length > 100)
    invalid("Full name is required (maximum 100 characters)");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120)
    invalid("Enter a valid email address");
  const mobile = normalizeMobile(body.mobileNumber);
  const roll =
    typeof body.rollNumber === "string"
      ? body.rollNumber.trim().toUpperCase()
      : "";
  const ids =
    role === "STUDENT" ? [body.academicBatchId] : body.assignedBatchIds;
  if (!Array.isArray(ids) || !ids.length || ids.some((id) => !positiveId(id)))
    invalid("Select valid academic batches");
  const batchIds = [...new Set(ids.map(String))];
  if (role === "STUDENT" && (!roll || roll.length > 50))
    invalid("Roll number is required (maximum 50 characters)");
  if (
    role === "STUDENT" &&
    body.cgpa !== undefined &&
    (typeof body.cgpa !== "number" ||
      !Number.isFinite(body.cgpa) ||
      body.cgpa < 0 ||
      body.cgpa > 10)
  )
    invalid("CGPA must be between 0 and 10");
  const passwordHash = options.validateOnly
    ? null
    : options.passwordHash || await bcrypt.hash(mobile, REGISTRATION_PASSWORD_COST);
  try {
    const work = async (client) => {
      // Registration requests for the same email serialize even before a users row exists.
      if (!options.validateOnly)
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
          [email],
        );
      const batches = await client.query(
        `SELECT * FROM academic_batches WHERE academic_batch_id=ANY($1::bigint[]) ORDER BY academic_batch_id ${options.validateOnly ? "" : "FOR UPDATE"}`,
        [batchIds],
      );
      if (
        batches.rows.length !== batchIds.length ||
        batches.rows.some((b) => b.status !== "active")
      )
        invalid("Select existing active academic batches");
      const duplicateUser = await client.query(
        `SELECT user_id FROM users WHERE lower(btrim(email))=$1`,
        [email],
      );
      if (duplicateUser.rows.length)
        invalid("This email already has a login account", 409);
      const batch = batches.rows[0];
      let student;
      let section = body.section ?? "";
      if (role === "STUDENT") {
        if (
          typeof section !== "string" ||
          section.length > 10 ||
          ((batch.sections || []).length && !batch.sections.includes(section))
        )
          invalid("Choose a section from the selected batch");
        student = await findStudentByIdentity(
          client,
          { rollNumber: roll, name, email, academicBatchId: batchIds[0] },
          { lock: !options.validateOnly },
        );
        if (student) {
          if (student.user_id)
            invalid("This student already has an account", 409);
          if (
            options.checkExistingDetails &&
            ((body.cgpa !== undefined && Number(student.cgpa) !== body.cgpa) ||
              (section && student.section && student.section !== section))
          )
            invalid(
              "Existing student CGPA or section conflicts with the supplied details",
              409,
            );
        }
      } else {
        const duplicateStudent = await client.query(
          `SELECT student_id FROM students WHERE lower(btrim(email))=$1`,
          [email],
        );
        if (duplicateStudent.rows.length)
          invalid("This email belongs to a student record", 409);
      }
      if (options.validateOnly)
        return { valid: true, linksExistingStudent: Boolean(student) };
      const account = { name, email, mobile, password_hash: passwordHash };
      let userId, studentId;
      if (role === "STUDENT") {
        const accounts = await insertStudentAccounts(client, [{
          ...account, roll, section, cgpa: body.cgpa ?? 0, studentId: student?.student_id,
        }], batch, actor);
        ({ userId, studentId } = accounts.get(email));
      } else {
        const users = await insertRegistrationUsers(client, [account], role);
        userId = String(users[0].user_id);
        await client.query(
          `UPDATE academic_batches SET trainer_ids=COALESCE(trainer_ids,'[]'::jsonb) || to_jsonb($1::text) WHERE academic_batch_id=ANY($2::bigint[])`,
          [userId, batchIds],
        );
        await writeRegistrationAudits(client, actor, role, users);
      }
      return {
        id: userId,
        userId,
        ...(studentId ? { studentId } : {}),
        name,
        email,
        role: role.toLowerCase(),
        status: "active",
        mustChangePassword: true,
        assignedBatchIds: batchIds,
      };
    };
    return options.client
      ? await work(options.client)
      : await withTransaction(work);
  } catch (error) {
    if (error.code === "23505")
      invalid("Email or roll number is already registered", 409);
    throw error;
  }
}
module.exports = { registerAccount, normalizeMobile, findStudentByIdentity, insertStudentAccounts, positiveId, REGISTRATION_PASSWORD_COST, MOBILE_FIRST_LOGIN };
