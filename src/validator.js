export function validate(description) {
  if (!description || typeof description !== 'string') {
    return 'description is required';
  }
  const trimmed = description.trim();
  if (trimmed.length < 10) {
    return 'description is too short — minimum 10 characters';
  }
  if (trimmed.length > 1000) {
    return 'description is too long — maximum 1000 characters';
  }
  return null; // valid
}
