export function isGroupDocumentRequest(request: Record<string, unknown>) {
  return request.request_method === "WITH_OTHERS" ||
    request.is_group_request === true || request.is_group_member === true;
}

export function documentPickupStudentId(request: Record<string, unknown>) {
  const collector = isGroupDocumentRequest(request) && request.pickup_student_id;
  return String(collector || request.student_id || "");
}

export function canPickUpDocument(request: Record<string, unknown>, studentId: string) {
  return Boolean(studentId) && documentPickupStudentId(request) === studentId;
}
