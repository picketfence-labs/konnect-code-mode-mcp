# JSON object compatibility for tool results

[日本語](tool-response-compatibility.md)

Before model dispatch, the Guide and A2A UI bind each tool result to its preceding assistant call ID and declared function name. An existing JSON object retains its exact content string. Arrays, null and scalars are embedded as their original validated JSON inside `{"result":...}`; non-JSON text is encoded as a string. MCP traffic is unchanged.

This supplies an object to Gemini function_response.response through the OpenAI-compatible relay. Opaque metadata, arguments and result values are preserved. Unknown IDs, duplicates and unresolved calls fail before dispatch. The final request bytes are normalized before budget reservation.

A bounded live diagnostic still returned HTTP400 after name-only repair. With object wrapping actually applied to one result, the next diagnostic observed two HTTP200 responses and refused the third request before dispatch. This supports the compatibility repair; it does not establish business goldens, all-sink safety, upstream PII nonexposure or actual billing. The fresh runtime retry is recorded separately.

Validation: 47 Guide tests in fixed Node22, 12 UI tests, production build/type checks, and three real-SDK localhost scenarios. Authentication values and raw Gateway responses are never stored here or in Git.
