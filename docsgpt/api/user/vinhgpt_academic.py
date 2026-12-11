"""Read and save an academic plan belonging to the authenticated student."""

import json
from pathlib import PurePath

from flask import Response, jsonify, request
from flask_restx import Resource
from pydantic import ValidationError
from sqlalchemy import text

from docsgpt.api.user.vinhgpt import _university_user_id, vinhgpt_ns
from docsgpt.core.vinhgpt_academic import AcademicRecord, academic_summary
from docsgpt.core.vinhgpt_academic_import import IMPORT_FIELDS, IMPORT_LIMIT, GradeImportError, parse_grade_import
from docsgpt.storage.db.repositories.vinhgpt_acl import VinhGPTACLRepository
from docsgpt.storage.db.session import db_readonly, db_session


@vinhgpt_ns.route('/vinhgpt/academic/import')
class UniversityAcademicImport(Resource):
    """Prepare a private preview for the existing revision-checked save flow."""

    def get(self) -> Response | tuple[dict, int]:
        """Provide the exact import header and an example with no real student data."""
        if denied := self._student_required():
            return denied
        sample = ','.join(IMPORT_FIELDS) + '\nSAMPLE01,Hoc phan mau,3,1,2026,,8.5,true,completed\n'
        return Response(sample, mimetype='text/csv', headers={
            'Cache-Control': 'private, no-store', 'Content-Disposition': 'attachment; filename="vinhunigpt-grades.csv"',
        })

    def post(self) -> Response | tuple[dict, int]:
        """Validate a student-owned upload and return the parsed rows without writing them."""
        if denied := self._student_required():
            return denied
        if request.content_length is None or request.content_length > IMPORT_LIMIT:
            return {'code': 'record_too_large'}, 413
        uploaded = request.files.get('file')
        if not uploaded or not uploaded.filename:
            return {'code': 'invalid_grade_import', 'row': 0}, 400
        try:
            courses = parse_grade_import(uploaded.stream, PurePath(uploaded.filename).suffix.lower())
        except GradeImportError as error:
            return {'code': 'invalid_grade_import', 'row': error.row}, 400
        response = jsonify({'courses': [course.model_dump(mode='json') for course in courses]})
        response.headers['Cache-Control'] = 'private, no-store'
        return response

    @staticmethod
    def _student_required() -> tuple[dict, int] | None:
        """Check the current principal and role before processing any spreadsheet data."""
        if not (user_id := _university_user_id()):
            return {'code': 'authentication_required'}, 401
        with db_readonly() as conn:
            if VinhGPTACLRepository(conn).get_role(user_id) != 'student':
                return {'code': 'student_required'}, 403
        return None


def _payload(record: AcademicRecord, revision: int) -> dict:
    """Return the student's inputs and derived values using the same revision."""
    return {"revision": revision, "record": record.model_dump(mode="json"), "summary": academic_summary(record)}


@vinhgpt_ns.route("/vinhgpt/academic/me")
class UniversityAcademicRecord(Resource):
    """A student-only resource, using identical persistence for Web and mobile."""

    def get(self):
        """Return only the caller's record or an empty study plan."""
        if not (user_id := _university_user_id()):
            return {"code": "authentication_required"}, 401
        with db_readonly() as conn:
            if VinhGPTACLRepository(conn).get_role(user_id) != "student":
                return {"code": "student_required"}, 403
            result = conn.execute(text(
                "SELECT revision, record FROM vinhgpt_academic_records WHERE user_id = :id"
            ), {"id": user_id}).mappings().one_or_none()
        response = jsonify(_payload(AcademicRecord.model_validate(result["record"]), result["revision"])
                           if result else _payload(AcademicRecord(), 0))
        response.headers["Cache-Control"] = "private, no-store"
        return response

    def put(self):
        """Replace the caller's self-reported data if its optimistic revision is current."""
        if not (user_id := _university_user_id()):
            return {"code": "authentication_required"}, 401
        if request.content_length is None or request.content_length > 256 * 1024:
            return {"code": "record_too_large"}, 413
        body = request.get_json(silent=True)
        if not isinstance(body, dict) or set(body) != {"revision", "record"}:
            return {"code": "invalid_academic_record"}, 400
        revision = body["revision"]
        if type(revision) is not int or not 0 <= revision < (1 << 31) - 1:
            return {"code": "invalid_academic_revision"}, 400
        try:
            record = AcademicRecord.model_validate(body["record"])
        except ValidationError as error:
            return {"code": "invalid_academic_record", "fields": [item["loc"] for item in error.errors()]}, 400
        values = {"id": user_id, "expected": revision, "data": json.dumps(record.model_dump(mode="json"))}
        with db_session() as conn:
            if VinhGPTACLRepository(conn).get_role(user_id) != "student":
                return {"code": "student_required"}, 403
            sql = (
                "INSERT INTO vinhgpt_academic_records (user_id, revision, record) VALUES (:id, 1, CAST(:data AS JSONB)) "
                "ON CONFLICT (user_id) DO NOTHING RETURNING revision"
                if revision == 0 else
                "UPDATE vinhgpt_academic_records SET record = CAST(:data AS JSONB), revision = revision + 1, "
                "updated_at = now() WHERE user_id = :id AND revision = :expected RETURNING revision"
            )
            updated = conn.execute(text(sql), values).scalar_one_or_none()
        if updated is None:
            return {"code": "academic_revision_changed"}, 409
        response = jsonify(_payload(record, updated))
        response.headers["Cache-Control"] = "private, no-store"
        return response
