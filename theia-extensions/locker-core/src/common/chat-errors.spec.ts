/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ChatErrorExplanation, ChatErrorKind, explainChatError, providerLabelForModel, redactKeys } from './chat-errors.js';

/*
 * The samples below are texts that Theia AI 1.78 puts into the chat when a request fails. The first
 * letter of each sample says where its text comes from:
 *
 *   C  a literal in installed code: Theia AI, Theia AI's own tests, or the SDK that Theia AI calls
 *   D  the provider's message or body is copied from the provider's documentation (where the
 *      documentation only gives the start of a message, the rest is filled in)
 *   S  a message the provider is known to send, taken from reports in issue trackers and forums or
 *      written from memory of them, not from a documentation page; ids and numbers in it are invented
 *   M  made up to fit the documented shape, for example the documentation's description of an error
 *      used as its message, or an invented web page
 *   R  copied from a run in which the SDK called a local server that refused the connection, closed it,
 *      never answered or showed a certificate nobody signed
 *   T  copied from a run of Theia AI's own client code (AnthropicModel, GoogleModel, OpenAiStreamingRetry)
 *      against a local server, for what those classes add, leave out or say themselves
 *   L  copied from a run in which the installed SDK called the provider's own API with a made-up key
 *      (the request id in Anthropic's answer is replaced by another)
 *
 * For D, S and M that origin is about the provider's words only. The text around them is added on the
 * way to the chat: the Anthropic SDK puts the status in front of the whole JSON body, the OpenAI SDK
 * (which Theia AI also uses for OpenRouter) puts it in front of the message alone, Google's SDK passes
 * the JSON body on, and Theia AI's extractErrorMessageWithCause joins causes with " | " and appends
 * ": code". Each of these texts was produced by letting a local server answer the installed SDK with
 * the body and passing the thrown error through that function; the sample is a copy of the result.
 *
 * Google's errors arrive in two forms. A request without streaming gets a JSON answer, which the SDK
 * passes on. A streaming request, which is what Theia AI sends unless streaming is switched off for the
 * model, gets the same body with the content type of a stream; the SDK then does not read it, but passes
 * it on as text in the message of a body of its own (the two L samples show both). Most of the Google
 * samples have the first form, and a test below puts every one of them into the second form as well.
 */

const CLAUDE = 'anthropic/claude-haiku-5-5';
const GPT = 'openai/gpt-x';
const ROUTED = 'openrouter/openai/gpt-x';
const GEMINI = 'google/gemini-2.5-flash';

/** Where the text comes from (see above), the kind it must get, and the text. */
type Sample = [source: 'C' | 'D' | 'S' | 'M' | 'R' | 'T' | 'L', kind: ChatErrorKind, raw: string];

const ANTHROPIC: Sample[] = [
    ['L', 'bad-key', '401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"},"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}'],
    ['C', 'bad-key', '401 status code (no body)'],
    ['M', 'bad-key', '403 {"type":"error","error":{"type":"permission_error","message":"Your API key does not have permission to use the specified '
        + 'resource."},"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}'],
    ['S', 'bad-key', '403 {"error":{"type":"forbidden","message":"Request not allowed"}}'],
    ['S', 'no-credit', '400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to '
        + 'Plans & Billing to upgrade or purchase credits."},"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}'],
    ['M', 'no-credit', '402 {"type":"error","error":{"type":"billing_error","message":"There is an issue with your billing or payment '
        + 'information."},"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}'],
    ['D', 'no-credit', '429 {"type":"error","error":{"type":"rate_limit_error","message":"You have reached your API usage limits: your organization has crossed its monthly '
        + 'API usage threshold, set based on your organization\'s API tier. You will regain access on 2026-09-01 at 00:00 '
        + 'UTC.","details":{"error_code":"enforced_spend_limit_reached"}},"request_id":"req_018EeWyXxfu5pfWkrYcMdjWG"}'],
    ['D', 'no-credit', '400 {"type":"error","error":{"type":"invalid_request_error","message":"You have reached your specified API usage limits. You will regain access on '
        + '2027-01-01 at 00:00 UTC."},"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}'],
    ['S', 'rate-limit', '429 {"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed the rate limit for your organization '
        + '(11111111-2222-3333-4444-555555555555) of 30,000 input tokens per minute. For details, refer to: https://docs.claude.com/en/api/rate-limits. You can see the '
        + 'response headers for current usage. Please reduce the prompt length or the maximum tokens requested, or try again later. You may also contact sales at '
        + 'https://www.anthropic.com/contact-sales to discuss your options for a rate limit increase."},"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}'],
    ['S', 'model-not-found', '404 {"type":"error","error":{"type":"not_found_error","message":"model: claude-3-opus-20240229"},"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}'],
    ['D', 'unknown', '404 {"type":"error","error":{"type":"not_found_error","message":"The requested resource could not be '
        + 'found."},"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}'],
    ['S', 'context-too-long', '400 {"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long: 215311 tokens > 200000 '
        + 'maximum"},"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}'],
    ['S', 'context-too-long', '400 {"type":"error","error":{"type":"invalid_request_error","message":"input length and `max_tokens` exceed context limit: 197202 + 21333 > '
        + '200000, decrease input length or `max_tokens` and try again"},"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}'],
    ['M', 'context-too-long', '413 {"type":"error","error":{"type":"request_too_large","message":"Request exceeds the maximum '
        + 'size"},"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}'],
    ['S', 'context-too-long', '413 <html>\r\n<head><title>413 Request Entity Too Large</title></head>\r\n<body>\r\n<center><h1>413 Request Entity Too '
        + 'Large</h1></center>\r\n<hr><center>nginx</center>\r\n</body>\r\n</html>\r\n'],
    ['S', 'refusal', '400 {"type":"error","error":{"type":"invalid_request_error","message":"Output blocked by content filtering '
        + 'policy"},"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}'],
    ['S', 'overloaded', '500 {"type":"error","error":{"type":"api_error","message":"Internal server error"},"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}'],
    ['D', 'overloaded', '529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"},"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}'],
    ['M', 'overloaded', '504 {"type":"error","error":{"type":"timeout_error","message":"The request timed out while '
        + 'processing."},"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}'],
    ['S', 'overloaded', '502 <html>\r\n<head><title>502 Bad Gateway</title></head>\r\n<body>\r\n<center><h1>502 Bad '
        + 'Gateway</h1></center>\r\n<hr><center>cloudflare</center>\r\n</body>\r\n</html>\r\n'],
    ['D', 'overloaded', '{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}'],
    ['M', 'overloaded', '{"type":"error","error":{"type":"api_error","message":"Internal server error"}}'],
    ['D', 'unknown', '400 {"type":"error","error":{"type":"invalid_request_error","message":"tool_choice: type \\"tool\\" and \\"any\\" are not supported for this '
        + 'model."},"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}'],
    ['D', 'unknown', '400 {"type":"error","error":{"type":"invalid_request_error","message":"\'claude-opus-5-5\' does not support tool types: '
        + 'computer_20251124."},"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}'],
    ['D', 'unknown', '400 {"type":"error","error":{"type":"invalid_request_error","message":"This model does not support assistant message prefill. The conversation must '
        + 'end with a user message."}}'],
    ['D', 'unknown', '400 {"type":"error","error":{"type":"invalid_request_error","message":"\\"thinking.type.enabled\\" is not supported for this model. Use '
        + '\\"thinking.type.adaptive\\" and \\"output_config.effort\\" to control thinking behavior."},"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}'],
    ['M', 'unknown', '403 <!DOCTYPE html>\n<html lang="en-US">\n<head>\n<title>Attention Required! | Cloudflare</title>\n<meta charset="UTF-8" '
        + '/>\n<style>body{margin:0;padding:0}</style>\n</head>\n<body>\n<h1>Sorry, you have been blocked</h1>\n<h2>You are unable to access this site</h2>\n<p>This '
        + 'website is using a security service to protect itself from online attacks. The action you just performed triggered the security '
        + 'solution.</p>\n<script>window._cf_translation = {"blocked_by":"firewall"};</script>\n</body>\n</html>\n'],
    ['R', 'network', 'Connection error. | fetch failed | connect ECONNREFUSED 127.0.0.1:37651'],
    ['R', 'network', 'Connection error. | fetch failed | getaddrinfo ENOTFOUND nonexistent-host.invalid'],
    ['R', 'network', 'Connection error. | fetch failed | other side closed: UND_ERR_SOCKET'],
    ['R', 'network', 'Connection error. | fetch failed | self-signed certificate; if the root CA is installed locally, try running Node.js with --use-system-ca: '
        + 'DEPTH_ZERO_SELF_SIGNED_CERT'],
    ['R', 'network', 'terminated | other side closed: UND_ERR_SOCKET'],
    ['R', 'network', 'Request timed out.'],
    ['R', 'cancelled', 'Request was aborted.'],
    ['T', 'bad-key', 'Failed to get response from Anthropic API: 401 {"type":"error","error":{"type":"authentication_error","message":"invalid '
        + 'x-api-key"},"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}'],
    ['T', 'overloaded', 'Failed to get response from Anthropic API: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"},'
        + '"request_id":"req_011CSHoEeqs5C35K2UUqR7Fy"}'],
    ['T', 'network', 'Failed to get response from Anthropic API: Connection error.'],
    ['T', 'output-limit', 'The response was stopped because it exceeded the max token limit of 4096.'],
    ['T', 'bad-key', 'Please provide ANTHROPIC_API_KEY in preferences or via environment variable'],
    ['T', 'unknown', 'Request must contain at least one message']
];

const OPENAI: Sample[] = [
    ['L', 'bad-key', '401 Incorrect API key provided: sk-proj-********************************0000. You can find your API key at '
        + 'https://platform.openai.com/account/api-keys.: invalid_api_key'],
    ['S', 'bad-key', '401 You didn\'t provide an API key. You need to provide your API key in an Authorization header using Bearer auth (i.e. Authorization: Bearer '
        + 'YOUR_KEY), or as the password field (with blank username) if you\'re accessing the API from your browser and are prompted for a username and password. You can '
        + 'obtain an API key from https://platform.openai.com/account/api-keys.'],
    ['D', 'bad-key', '401 You must be a member of an organization to use the API. Please contact us through our help center at help.openai.com.'],
    ['S', 'bad-key', '403 Project `proj_abc123` does not have access to model `gpt-x`: model_not_found'],
    ['S', 'bad-key', '404 Your organization must be verified to use the model `gpt-x`. Please go to: https://platform.openai.com/settings/organization/general and click on '
        + 'Verify Organization. If you just verified, it can take up to 15 minutes for access to propagate.: model_not_found'],
    ['S', 'bad-key', '403 error code: 1020'],
    ['S', 'bad-key', '401 You have insufficient permissions for this operation. Missing scopes: model.request. Check that you have the correct role in your organization '
        + '(Reader, Writer, Owner) and project (Member, Owner), and if you\'re using a restricted API key, that it has the necessary scopes.'],
    ['M', 'bad-key', '401 IP not authorized. Your request IP does not match the configured IP allowlist for your project or organization.'],
    ['D', 'no-credit', '429 You exceeded your current quota, please check your plan and billing details. For more information on this error, read the docs: '
        + 'https://platform.openai.com/docs/guides/error-codes/api-errors.: insufficient_quota'],
    ['M', 'no-credit', '429 Your organization has no prepaid credits remaining.: credit_balance_exhausted'],
    ['M', 'no-credit', '429 Your organization reached its enforced spend limit.: organization_spend_limit_exceeded'],
    ['M', 'no-credit', '429 Your organization reached its OpenAI-assigned usage limit.: organization_usage_limit_exceeded'],
    ['S', 'no-credit', '429 Your account is not active, please check your billing details on our website.: billing_not_active'],
    ['S', 'no-credit', '400 Billing hard limit has been reached: billing_hard_limit_reached'],
    ['S', 'rate-limit', '429 Rate limit reached for gpt-4o in organization org-abc123 on tokens per min (TPM): Limit 30000, Used 28500, Requested 2200. Please try again in '
        + '1.4s. Visit https://platform.openai.com/account/rate-limits to learn more.: rate_limit_exceeded'],
    ['S', 'rate-limit', '429 Rate limit reached for gpt-4o in organization org-abc123 on requests per day (RPD): Limit 200, Used 200, Requested 1. Please try again in '
        + '7m12s. Visit https://platform.openai.com/account/rate-limits to learn more.: rate_limit_exceeded'],
    ['S', 'rate-limit', '429 Request too large for gpt-4o in organization org-abc123 on tokens per min (TPM): Limit 30000, Requested 45231. The input or output tokens must '
        + 'be reduced in order to run successfully. Visit https://platform.openai.com/account/rate-limits to learn more.: rate_limit_exceeded'],
    ['M', 'rate-limit', '429 Your request rate increased too quickly.: slow_down'],
    ['S', 'model-not-found', '404 The model `gpt-9-ultra` does not exist or you do not have access to it.: model_not_found'],
    ['S', 'model-not-found', '404 The model `text-davinci-003` has been deprecated, learn more here: https://platform.openai.com/docs/deprecations: model_not_found'],
    ['S', 'unknown', '404 Invalid URL (POST /v1/chat/completion)'],
    ['S', 'context-too-long', '400 This model\'s maximum context length is 128000 tokens. However, your messages resulted in 135421 tokens. Please reduce the length of the '
        + 'messages.: context_length_exceeded'],
    ['S', 'context-too-long', '400 Your input exceeds the context window of this model. Please adjust your input and try again.: context_length_exceeded'],
    ['S', 'unknown', '400 Invalid \'tools[0].function.description\': string too long. Expected a string with maximum length 1024, but got a string with length 1300 '
        + 'instead.: string_above_max_length'],
    ['S', 'no-tool-support', '400 Unsupported parameter: \'tools\' is not supported with this model.: unsupported_parameter'],
    ['S', 'refusal', '400 Invalid prompt: your prompt was flagged as potentially violating our usage policy. Please try again with a different prompt: '
        + 'https://platform.openai.com/docs/guides/reasoning#advice-on-prompting: invalid_prompt'],
    ['S', 'refusal', '400 Your input image may contain content that is not allowed by our safety system.: content_policy_violation'],
    ['D', 'unknown', '403 Country, region, or territory not supported: unsupported_country_region_territory'],
    ['S', 'overloaded', '500 The server had an error while processing your request. Sorry about that!'],
    ['S', 'overloaded', '503 That model is currently overloaded with other requests. You can retry your request, or contact us through our help center at help.openai.com if '
        + 'the error persists.'],
    ['M', 'overloaded', '503 The requested model is temporarily overloaded.: server_is_overloaded'],
    ['S', 'overloaded', '502 <html>\r\n<head><title>502 Bad Gateway</title></head>\r\n<body>\r\n<center><h1>502 Bad '
        + 'Gateway</h1></center>\r\n<hr><center>cloudflare</center>\r\n</body>\r\n</html>\r\n'],
    ['M', 'unknown', '403 <!DOCTYPE html>\n<html lang="en-US">\n<head>\n<title>Attention Required! | Cloudflare</title>\n<meta charset="UTF-8" '
        + '/>\n<style>body{margin:0;padding:0}</style>\n</head>\n<body>\n<h1>Sorry, you have been blocked</h1>\n<h2>You are unable to access this site</h2>\n<p>This '
        + 'website is using a security service to protect itself from online attacks. The action you just performed triggered the security '
        + 'solution.</p>\n<script>window._cf_translation = {"blocked_by":"firewall"};</script>\n</body>\n</html>\n'],
    ['M', 'unknown', '401 <html>\r\n<head><title>401 Authorization Required</title></head>\r\n<body>\r\n<center><h1>401 Authorization '
        + 'Required</h1></center>\r\n<hr><center>nginx</center>\r\n</body>\r\n</html>\r\n'],
    ['R', 'network', 'Connection error. | fetch failed | connect ECONNREFUSED 127.0.0.1:37651'],
    ['R', 'network', 'Connection error. | fetch failed | C0C4711FEA750000:error:0A00010B:SSL routines:tls_validate_record_header:wrong version '
        + 'number:../deps/openssl/openssl/ssl/record/methods/tlsany_meth.c:78:\n: ERR_SSL_WRONG_VERSION_NUMBER'],
    ['R', 'network', 'terminated | other side closed: UND_ERR_SOCKET'],
    ['R', 'network', 'Request timed out. | This operation was aborted'],
    ['C', 'network', 'getaddrinfo EAI_AGAIN api.openai.com'],
    ['C', 'bad-key', 'Please provide OPENAI_API_KEY in preferences or via environment variable'],
    ['T', 'overloaded', 'An error occurred while processing your request. You can retry your request, or contact us through our help center at help.openai.com if the error '
        + 'persists. Please include the request ID req_abc123 in your message.: server_error'],
    ['T', 'rate-limit', 'Rate limit reached for gpt-x in organization org-abc123 on tokens per min (TPM): Limit 30000, Used 28500, Requested 2200. Please try again in 1.4s. '
        + 'Visit https://platform.openai.com/account/rate-limits to learn more.: rate_limit_exceeded'],
    ['T', 'bad-key', 'Invalid API key provided: invalid_api_key'],
    ['T', 'unknown', 'OpenAI response failed.'],
    ['C', 'output-limit', 'Could not parse response content as the length limit was reached'],
    ['C', 'refusal', 'Could not parse response content as the request was rejected by the content filter']
];

const OPENROUTER: Sample[] = [
    ['L', 'bad-key', '401 User not found.'],
    ['D', 'bad-key', '401 Invalid API key: this is not an OpenRouter API key'],
    ['D', 'bad-key', '401 Missing Authentication header'],
    ['D', 'bad-key', '401 API key expired'],
    ['D', 'bad-key', '401 No cookie auth credentials found'],
    ['D', 'bad-key', '401 No API key in the Authorization header'],
    ['S', 'bad-key', '401 No auth credentials found'],
    ['S', 'no-credit', '402 Insufficient credits. Add more using https://openrouter.ai/settings/credits'],
    ['S', 'no-credit', '402 This request requires more credits, or fewer max_tokens. You requested up to 32000 tokens, but can only afford 1204. To increase, visit '
        + 'https://openrouter.ai/settings/credits and upgrade to a paid account'],
    ['D', 'no-credit', '402 This request would exceed your available credits given your current in-flight requests. Retry after in-flight requests settle, or add credits.'],
    ['D', 'no-credit', '403 Budget limit exceeded (weekly limit). Contact your org admin. $52.00 of $50.00 used; resets 2026-10-12T00:00:00.000Z.'],
    ['S', 'no-credit', '403 Key limit exceeded. Manage it using https://openrouter.ai/settings/keys'],
    ['D', 'refusal', '403 Request blocked: prompt injection patterns detected'],
    ['S', 'refusal', '403 anthropic/claude-x requires moderation on Anthropic. Your input was flagged for "violence/graphic". No credits were charged.'],
    ['S', 'no-tool-support', '404 No endpoints found that support tool use. To learn more about provider routing, visit: https://openrouter.ai/docs/provider-routing'],
    ['S', 'model-not-found', '404 No endpoints found matching your data policy (Free model publication). Configure: https://openrouter.ai/settings/privacy'],
    ['S', 'model-not-found', '400 made-up/model-9 is not a valid model ID'],
    ['S', 'model-not-found', '404 No endpoints found for google/gemini-2.0-flash-exp:free.'],
    ['S', 'rate-limit', '429 Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day'],
    ['S', 'rate-limit', '429 Rate limit exceeded: free-models-per-min. '],
    ['S', 'rate-limit', '429 Provider returned error'],
    ['S', 'overloaded', '502 Provider returned error'],
    ['S', 'unknown', '400 Provider returned error'],
    ['M', 'overloaded', '503 No instances available'],
    ['D', 'overloaded', '408 Your request timed out'],
    ['S', 'context-too-long', '400 This endpoint\'s maximum context length is 131072 tokens. However, you requested about 140211 tokens (136115 of text input, 4096 in the '
        + 'output). Please reduce the length of either one, or use the "middle-out" transform to compress your prompt automatically.'],
    ['D', 'rate-limit', 'Rate limit exceeded'],
    ['D', 'overloaded', 'Provider disconnected mid-stream'],
    ['M', 'overloaded', 'Internal Server Error'],
    ['M', 'unknown', '400 "Bad request: messages is required"']
];

const GOOGLE: Sample[] = [
    ['L', 'bad-key', '{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT",'
        + '"details":[{"@type":"type.googleapis.com/google.rpc.ErrorInfo","reason":"API_KEY_INVALID","domain":"googleapis.com",'
        + '"metadata":{"service":"generativelanguage.googleapis.com"}},{"@type":"type.googleapis.com/google.rpc.LocalizedMessage","locale":"en-US","message":"API key not '
        + 'valid. Please pass a valid API key."}]}}'],
    ['L', 'bad-key', '{"error":{"message":"{\\n  \\"error\\": {\\n    \\"code\\": 400,\\n    \\"message\\": \\"API key not valid. Please pass a valid API key.\\",\\n    '
        + '\\"status\\": \\"INVALID_ARGUMENT\\",\\n    \\"details\\": [\\n      {\\n        \\"@type\\": \\"type.googleapis.com/google.rpc.ErrorInfo\\",\\n        '
        + '\\"reason\\": \\"API_KEY_INVALID\\",\\n        \\"domain\\": \\"googleapis.com\\",\\n        \\"metadata\\": {\\n          \\"service\\": '
        + '\\"generativelanguage.googleapis.com\\"\\n        }\\n      },\\n      {\\n        \\"@type\\": \\"type.googleapis.com/google.rpc.LocalizedMessage\\",\\n       '
        + ' \\"locale\\": \\"en-US\\",\\n        \\"message\\": \\"API key not valid. Please pass a valid API key.\\"\\n      }\\n    ]\\n  '
        + '}\\n}\\n","code":400,"status":""}}'],
    ['S', 'bad-key', '{"error":{"code":400,"message":"API key expired. Please renew the API key.","status":"INVALID_ARGUMENT",'
        + '"details":[{"@type":"type.googleapis.com/google.rpc.ErrorInfo","reason":"API_KEY_INVALID","domain":"googleapis.com",'
        + '"metadata":{"service":"generativelanguage.googleapis.com"}}]}}'],
    ['S', 'bad-key', '{"error":{"code":403,"message":"Your API key was reported as leaked. Please use another API key.","status":"PERMISSION_DENIED"}}'],
    ['S', 'bad-key', '{"error":{"code":403,"message":"Permission denied: Consumer \'api_key:AIzaSyFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE00\' has been '
        + 'suspended.","status":"PERMISSION_DENIED","details":[{"@type":"type.googleapis.com/google.rpc.ErrorInfo","reason":"CONSUMER_SUSPENDED","domain":"googleapis.com",'
        + '"metadata":{"consumer":"projects/123456789012","service":"generativelanguage.googleapis.com"}}]}}'],
    ['S', 'bad-key', '{"error":{"code":403,"message":"Method doesn\'t allow unregistered callers (callers without established identity). Please use API Key or other form of '
        + 'API consumer identity to call this API.","status":"PERMISSION_DENIED"}}'],
    ['D', 'bad-key', '{"error":{"code":403,"message":"Your project has been denied access. Please contact support.","status":"PERMISSION_DENIED"}}'],
    ['S', 'bad-key', '{"error":{"code":403,"message":"Generative Language API has not been used in project 123456789012 before or it is disabled. Enable it by visiting '
        + 'https://console.developers.google.com/apis/api/generativelanguage.googleapis.com/overview?project=123456789012 then retry. If you enabled this API recently, '
        + 'wait a few minutes for the action to propagate to our systems and retry.","status":"PERMISSION_DENIED"}}'],
    ['S', 'bad-key', '{"error":{"code":401,"message":"Request had invalid authentication credentials. Expected OAuth 2 access token, login cookie or other valid '
        + 'authentication credential. See https://developers.google.com/identity/sign-in/web/devconsole-project.","status":"UNAUTHENTICATED"}}'],
    ['S', 'no-credit', '{"error":{"code":429,"message":"Your prepayment credits are depleted. Please go to AI Studio at https://ai.studio/projects to manage your project '
        + 'and billing.","status":"RESOURCE_EXHAUSTED"}}'],
    ['S', 'no-credit', '{"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details. For more information on this error, '
        + 'head to: https://ai.google.dev/gemini-api/docs/rate-limits. To monitor your current usage, head to: https://ai.dev/usage?tab=rate-limit. \\n* Quota exceeded '
        + 'for metric: generativelanguage.googleapis.com/generate_content_free_tier_input_token_count, limit: 0, model: gemini-2.5-pro\\n* Quota exceeded for metric: '
        + 'generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: gemini-2.5-pro\\nPlease retry in '
        + '12.401238392s.","status":"RESOURCE_EXHAUSTED","details":[{"@type":"type.googleapis.com/google.rpc.QuotaFailure",'
        + '"violations":[{"quotaMetric":"generativelanguage.googleapis.com/generate_content_free_tier_input_token_count",'
        + '"quotaId":"GenerateContentInputTokensPerModelPerMinute-FreeTier","quotaDimensions":{"location":"global","model":"gemini-2.5-pro"}},'
        + '{"quotaMetric":"generativelanguage.googleapis.com/generate_content_free_tier_requests","quotaId":"GenerateRequestsPerMinutePerProjectPerModel-FreeTier",'
        + '"quotaDimensions":{"location":"global","model":"gemini-2.5-pro"}}]},{"@type":"type.googleapis.com/google.rpc.RetryInfo","retryDelay":"12s"}]}}'],
    ['M', 'no-credit', '{"error":{"code":400,"message":"Gemini API free tier is not available in your country. Please enable billing on your project in Google AI '
        + 'Studio.","status":"FAILED_PRECONDITION"}}'],
    ['S', 'rate-limit', '{"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details. For more information on this error, '
        + 'head to: https://ai.google.dev/gemini-api/docs/rate-limits. To monitor your current usage, head to: https://ai.dev/usage?tab=rate-limit. \\n* Quota exceeded '
        + 'for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 10, model: gemini-2.5-flash\\nPlease retry in '
        + '39.553270582s.","status":"RESOURCE_EXHAUSTED","details":[{"@type":"type.googleapis.com/google.rpc.QuotaFailure",'
        + '"violations":[{"quotaMetric":"generativelanguage.googleapis.com/generate_content_free_tier_requests",'
        + '"quotaId":"GenerateRequestsPerMinutePerProjectPerModel-FreeTier","quotaDimensions":{"location":"global","model":"gemini-2.5-flash"},"quotaValue":"10"}]},'
        + '{"@type":"type.googleapis.com/google.rpc.RetryInfo","retryDelay":"39s"}]}}'],
    ['S', 'rate-limit', '{"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details. For more information on this error, '
        + 'head to: https://ai.google.dev/gemini-api/docs/rate-limits. To monitor your current usage, head to: https://ai.dev/usage?tab=rate-limit. \\n* Quota exceeded '
        + 'for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 250, model: gemini-2.5-flash\\nPlease retry in '
        + '31.719430116s.","status":"RESOURCE_EXHAUSTED","details":[{"@type":"type.googleapis.com/google.rpc.QuotaFailure",'
        + '"violations":[{"quotaMetric":"generativelanguage.googleapis.com/generate_content_free_tier_requests",'
        + '"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier","quotaDimensions":{"location":"global","model":"gemini-2.5-flash"},"quotaValue":"250"}]},'
        + '{"@type":"type.googleapis.com/google.rpc.RetryInfo","retryDelay":"31s"}]}}'],
    ['S', 'rate-limit', '{"error":{"code":429,"message":"Resource has been exhausted (e.g. check quota).","status":"RESOURCE_EXHAUSTED"}}'],
    ['S', 'rate-limit', '{"error":{"message":"{\\n  \\"error\\": {\\n    \\"code\\": 429,\\n    \\"message\\": \\"Resource has been exhausted (e.g. check quota).\\",\\n    '
        + '\\"status\\": \\"RESOURCE_EXHAUSTED\\"\\n  }\\n}\\n","code":429,"status":"Too Many Requests"}}'],
    ['S', 'model-not-found', '{"error":{"code":404,"message":"models/gemini-1.0-pro is not found for API version v1beta, or is not supported for generateContent. Call '
        + 'ListModels to see the list of available models and their supported methods.","status":"NOT_FOUND"}}'],
    ['S', 'context-too-long', '{"error":{"code":400,"message":"The input token count (1203455) exceeds the maximum number of tokens allowed '
        + '(1048576).","status":"INVALID_ARGUMENT"}}'],
    ['S', 'no-tool-support', '{"error":{"code":400,"message":"Function calling is not enabled for models/gemini-2.0-flash-thinking-exp","status":"INVALID_ARGUMENT"}}'],
    ['S', 'unknown', '{"error":{"code":400,"message":"User location is not supported for the API use.","status":"FAILED_PRECONDITION"}}'],
    ['S', 'unknown', '{"error":{"code":400,"message":"Request contains an invalid argument.","status":"INVALID_ARGUMENT"}}'],
    ['S', 'overloaded', '{"error":{"code":500,"message":"An internal error has occurred. Please retry or report in '
        + 'https://developers.generativeai.google/guide/troubleshooting","status":"INTERNAL"}}'],
    ['S', 'overloaded', '{"error":{"code":503,"message":"The model is overloaded. Please try again later.","status":"UNAVAILABLE"}}'],
    ['S', 'overloaded', '{"error":{"message":"{\\n  \\"error\\": {\\n    \\"code\\": 503,\\n    \\"message\\": \\"The model is overloaded. Please try again later.\\",\\n    '
        + '\\"status\\": \\"UNAVAILABLE\\"\\n  }\\n}\\n","code":503,"status":"Service Unavailable"}}'],
    ['M', 'overloaded', '{"error":{"code":504,"message":"Deadline expired before operation could complete.","status":"DEADLINE_EXCEEDED"}}'],
    ['M', 'overloaded', '{"error":{"message":"<html><head><title>502 Bad Gateway</title></head><body>Bad Gateway</body></html>","code":502,"status":"Bad Gateway"}}'],
    ['S', 'overloaded', 'got status: UNAVAILABLE. {"error":{"code":503,"message":"The model is overloaded. Please try again later.","status":"UNAVAILABLE"}}'],
    ['M', 'unknown', '{"error":{"message":"<!DOCTYPE html>\\n<html lang=\\"en-US\\">\\n<head>\\n<title>Attention Required! | Cloudflare</title>\\n<meta charset=\\"UTF-8\\" '
        + '/>\\n<style>body{margin:0;padding:0}</style>\\n</head>\\n<body>\\n<h1>Sorry, you have been blocked</h1>\\n<h2>You are unable to access this site</h2>\\n<p>This '
        + 'website is using a security service to protect itself from online attacks. The action you just performed triggered the security '
        + 'solution.</p>\\n<script>window._cf_translation = {\\"blocked_by\\":\\"firewall\\"};</script>\\n</body>\\n</html>\\n","code":403,"status":"Forbidden"}}'],
    ['R', 'network', 'fetch failed | connect ECONNREFUSED 127.0.0.1:37651'],
    ['R', 'network', 'fetch failed | getaddrinfo ENOTFOUND nonexistent-host.invalid'],
    ['R', 'network', 'fetch failed | other side closed: UND_ERR_SOCKET'],
    ['R', 'network', 'fetch failed | self-signed certificate; if the root CA is installed locally, try running Node.js with --use-system-ca: DEPTH_ZERO_SELF_SIGNED_CERT'],
    ['R', 'network', 'fetch failed | Connect Timeout Error (attempted address: 10.255.255.1:80, timeout: 10000ms): UND_ERR_CONNECT_TIMEOUT'],
    ['T', 'output-limit', 'Unexpected finish reason: MAX_TOKENS'],
    ['T', 'refusal', 'Unexpected finish reason: SAFETY'],
    ['T', 'refusal', 'Unexpected finish reason: RECITATION'],
    ['T', 'refusal', 'Unexpected finish reason: PROHIBITED_CONTENT'],
    ['T', 'unknown', 'Unexpected finish reason: OTHER'],
    ['T', 'bad-key', 'Please provide GOOGLE_API_KEY in preferences or via environment variable']
];

const ANY: Sample[] = [
    ['C', 'cancelled', 'Canceled'],
    ['C', 'cancelled', 'Chat request canceled'],
    ['C', 'bad-key', 'Couldn\'t find a ready language model for agent Coder. Please check your setup!'],
    ['C', 'bad-key', 'Couldn\'t find a matching language model. Please check your setup!'],
    ['C', 'model-not-found', 'Request was sent to non-existent language model anthropic/claude-x'],
    ['C', 'unknown', 'AI features are not available in untrusted workspaces.'],
    ['C', 'network', 'fetch failed'],
    ['C', 'network', 'fetch failed | getaddrinfo ENOTFOUND api.example.com'],
    ['C', 'network', 'fetch failed | ETIMEDOUT'],
    ['C', 'network', 'fetch failed | ECONNRESET'],
    ['C', 'network', 'fetch failed | self-signed certificate in certificate chain'],
    ['C', 'network', 'fetch failed | CERT_HAS_EXPIRED'],
    ['C', 'network', 'fetch failed | DEPTH_ZERO_SELF_SIGNED_CERT'],
    ['C', 'network', 'fetch failed | UND_ERR_CONNECT_TIMEOUT'],
    ['C', 'network', 'fetch failed | Headers Timeout Error: UND_ERR_HEADERS_TIMEOUT'],
    ['C', 'network', 'terminated | Body Timeout Error: UND_ERR_BODY_TIMEOUT'],
    ['C', 'unknown', '{"error":{"message":"ECONNRESET is not a valid parameter"}}']
];
const ALL: [name: string, modelId: string | undefined, samples: Sample[]][] = [
    ['Anthropic', CLAUDE, ANTHROPIC],
    ['OpenAI', GPT, OPENAI],
    ['OpenRouter', ROUTED, OPENROUTER],
    ['Google', GEMINI, GOOGLE],
    ['no provider', undefined, ANY]
];

const explain = (raw: string, modelId?: string): ChatErrorExplanation => explainChatError(new Error(raw), { modelId });

/** Title and detail in one line. */
const told = (raw: string, modelId?: string): string => {
    const { title, detail } = explain(raw, modelId);
    return `${title} | ${detail}`;
};

/** The collected message that contains `part`. */
const sample = (samples: Sample[], part: string): string => {
    const found = samples.find(([, , raw]) => raw.includes(part));
    assert.ok(found, `no sample contains "${part}"`);
    return found[2];
};

for (const [name, modelId, samples] of ALL) {
    test(`${name}: every collected message gets its kind`, () => {
        const wrong: string[] = [];
        for (const [source, kind, raw] of samples) {
            const found = explain(raw, modelId).kind;
            if (found !== kind) {
                wrong.push(`[${source}] ${found} instead of ${kind}: ${raw.slice(0, 120)}`);
            }
        }
        assert.deepEqual(wrong, []);
    });
}

/**
 * A failed streaming request to Google, as its SDK passes it on. Google answers with the content type of a
 * stream, so the SDK does not read the body as JSON: it puts the body, as the text it came in, into the
 * message of a body of its own. The status text in that body is empty when the answer came over HTTP/2.
 */
const asGoogleStreamError = (raw: string): string => {
    const body = JSON.parse(raw) as { error: { code: number } };
    return JSON.stringify({ error: { message: `${JSON.stringify(body, undefined, 2)}\n`, code: body.error.code, status: '' } });
};

test('Google: the error of a streaming request, which arrives wrapped once more, is explained like the plain one', () => {
    // The helper does what the SDK does: it turns the live answer to a plain request into the live answer to a streaming one.
    const live = GOOGLE.filter(([source]) => source === 'L').map(([, , raw]) => raw);
    assert.equal(live.length, 2);
    assert.equal(asGoogleStreamError(live[0]), live[1]);
    const plain = GOOGLE.filter(([, , raw]) => raw.startsWith('{"error":{"code"'));
    assert.ok(plain.length > 20, String(plain.length));
    for (const [, , raw] of plain) {
        assert.deepEqual(explain(asGoogleStreamError(raw), GEMINI), explain(raw, GEMINI), raw);
    }
    // What the provider said is found inside the wrapping, and the wrapping is not shown.
    const invalid = 'Google returned an error (HTTP 400): Request contains an invalid argument.';
    assert.equal(explain(sample(GOOGLE, 'invalid argument'), GEMINI).detail, invalid);
    assert.equal(explain(asGoogleStreamError(sample(GOOGLE, 'invalid argument')), GEMINI).detail, invalid);
});

test('no explanation repeats JSON, shows a key, runs long or offers a page it does not name', () => {
    for (const [, modelId, samples] of ALL) {
        for (const [, , raw] of samples) {
            const { kind, title, detail, openProviders } = explain(raw, modelId);
            const about = `${kind}: ${title} | ${detail}`;
            assert.match(title, /^[A-Z][^.]*[^.\s]$/, about);
            assert.ok(title.length <= 45, about);
            assert.ok(detail.length <= 400, about);
            assert.doesNotMatch(detail, /[{}]|"\w+":|<\/?\w+>/, about);
            assert.doesNotMatch(about, /sk-\w|AIza|\[object /, about);
            assert.equal(openProviders, detail.includes('Providers & keys'), about);
            if (title !== 'Something went wrong') {
                assert.match(detail, /\.$/, about);
                assert.ok((detail.match(/[.!?](?=\s|$)/g) ?? []).length <= 2, about);
            }
        }
    }
});

test('the provider label comes from the first part of the model id', () => {
    assert.equal(providerLabelForModel('anthropic/claude-haiku-5-5'), 'Anthropic');
    assert.equal(providerLabelForModel('openrouter/openai/gpt-x'), 'OpenRouter');
    assert.equal(providerLabelForModel('openrouter/anthropic/claude-haiku-5-5'), 'OpenRouter');
    assert.equal(providerLabelForModel('openai/gpt-x'), 'OpenAI');
    assert.equal(providerLabelForModel('google/gemini-2.5-flash'), 'Google');
    assert.equal(providerLabelForModel('ollama/llama3'), undefined);
    assert.equal(providerLabelForModel('claude-haiku-5-5'), undefined);
    assert.equal(providerLabelForModel(''), undefined);
    assert.equal(providerLabelForModel(undefined), undefined);
});

test('the provider is named when the model id tells which one it is', () => {
    const busy = '429 Too Many Requests';
    assert.match(explain(busy, CLAUDE).detail, /^Anthropic says /);
    assert.match(explain(busy, GPT).detail, /^OpenAI says /);
    assert.match(explain(busy, ROUTED).detail, /^OpenRouter says /);
    assert.match(explain(busy, GEMINI).detail, /^Google says /);
    assert.match(explain(busy).detail, /^The provider says /);
    assert.match(explain(busy, 'ollama/llama3').detail, /^The provider says /);
    assert.equal(explain('fetch failed', GEMINI).title, 'No connection to Google');
    assert.equal(explain('fetch failed').title, 'No connection to the provider');
    assert.equal(explain('402 Payment Required', ROUTED).title, 'Billing problem at OpenRouter');
    assert.equal(explain('402 Payment Required').title, 'Billing problem');
});

test('key problems: the advice depends on what is wrong with the key', () => {
    assert.equal(told(sample(ANTHROPIC, 'invalid x-api-key'), CLAUDE),
        'The API key was not accepted | Anthropic did not accept this key. '
        + 'Check that it has not been deleted, then paste the whole key again under Providers & keys.');
    assert.equal(told(sample(OPENAI, 'provide an API key'), GPT),
        'No API key for OpenAI | OpenAI needs an API key and did not get one. Add your key under Providers & keys.');
    assert.equal(told(sample(GOOGLE, 'reported as leaked'), GEMINI),
        'The API key can no longer be used | Google says this key has expired or been switched off. '
        + "Create a new key on Google's website and paste it under Providers & keys.");
    assert.equal(told(sample(ANTHROPIC, 'permission_error'), CLAUDE),
        'Not allowed by Anthropic | Anthropic did not allow this request, so this key or its account may not have access to this model. '
        + "Check that on Anthropic's website, or pick another model under Providers & keys.");
    assert.equal(told(sample(ANY, 'ready language model')),
        'No model is ready to use | No connected model was found for this chat. Add an API key or choose a model under Providers & keys.');
    // HTTP 401 with a key that is fine: the advice must not be to paste the key again.
    for (const part of ['member of an organization', 'insufficient permissions', 'IP not authorized']) {
        assert.equal(explain(sample(OPENAI, part), GPT).title, 'Not allowed by OpenAI', part);
    }
    for (const part of ['No API key in the Authorization header', 'No cookie auth credentials found', 'No auth credentials found']) {
        assert.equal(explain(sample(OPENROUTER, part), ROUTED).title, 'No API key for OpenRouter', part);
    }
    assert.equal(explain(sample(GOOGLE, 'unregistered callers'), GEMINI).title, 'No API key for Google');
    assert.equal(explain(sample(ANTHROPIC, 'Please provide ANTHROPIC_API_KEY'), CLAUDE).title, 'No API key for Anthropic');
    assert.equal(explain(sample(OPENROUTER, 'API key expired'), ROUTED).title, 'The API key can no longer be used');
    assert.equal(explain(sample(GOOGLE, 'API key expired'), GEMINI).title, 'The API key can no longer be used');
    assert.equal(explain(sample(GOOGLE, 'has been suspended'), GEMINI).title, 'The API key can no longer be used');
    // Google answers HTTP 400 for a wrong key and HTTP 401 for something that is not a key at all.
    assert.equal(explain(sample(GOOGLE, 'API key not valid'), GEMINI).title, 'The API key was not accepted');
    assert.equal(explain(sample(GOOGLE, 'UNAUTHENTICATED'), GEMINI).title, 'The API key was not accepted');
});

test('money problems say whose limit it is and which kind', () => {
    assert.equal(told(sample(OPENROUTER, 'Insufficient credits'), ROUTED),
        'Not enough credit at OpenRouter | OpenRouter says this account does not have enough credit for this request. '
        + "Add credit on OpenRouter's website, or switch to another model under Providers & keys.");
    assert.equal(told(sample(ANTHROPIC, 'enforced_spend_limit_reached'), CLAUDE),
        'Spending limit reached at Anthropic | Anthropic says this key or account has reached its spending limit. '
        + "Raise the limit on Anthropic's website or wait for it to reset, or switch to another model under Providers & keys.");
    assert.equal(told(sample(OPENAI, 'insufficient_quota'), GPT),
        'Billing problem at OpenAI | OpenAI says the plan or billing of this account does not cover this request. '
        + "Check your plan and billing on OpenAI's website, or switch to another model under Providers & keys.");
    assert.equal(told(sample(GOOGLE, 'limit: 0'), GEMINI),
        'Not included in your plan at Google | Google says the plan of this key allows no requests to this model, so waiting will not help. '
        + "Pick another model under Providers & keys, or change the plan on Google's website.");
    assert.equal(told(sample(OPENROUTER, 'in-flight requests'), ROUTED),
        'Not enough credit at OpenRouter | OpenRouter says the requests that are still running use up the credit this account has left. '
        + "Wait for them to finish and try again, or add credit on OpenRouter's website.");
    assert.equal(explain(sample(OPENROUTER, 'can only afford'), ROUTED).title, 'Not enough credit at OpenRouter');
    assert.equal(explain(sample(OPENROUTER, 'Key limit exceeded'), ROUTED).title, 'Spending limit reached at OpenRouter');
    assert.equal(explain(sample(OPENAI, 'organization_usage_limit_exceeded'), GPT).title, 'Spending limit reached at OpenAI');
    assert.equal(explain(sample(OPENAI, 'billing_not_active'), GPT).title, 'Billing problem at OpenAI');
    assert.equal(explain(sample(OPENAI, 'credit_balance_exhausted'), GPT).title, 'Not enough credit at OpenAI');
});

test('limits say whether waiting helps', () => {
    assert.equal(told(sample(ANTHROPIC, 'input tokens per minute'), CLAUDE),
        'Too many requests right now | Anthropic says this key is sending too much too quickly. Wait a minute and try again.');
    assert.equal(told(sample(OPENROUTER, 'free-models-per-day'), ROUTED),
        'Daily limit reached | OpenRouter says this key has reached its limit for the day. '
        + 'Try again tomorrow, or pick another model under Providers & keys.');
    assert.equal(told(sample(OPENAI, 'requests per day (RPD)'), GPT),
        'Daily limit reached | OpenAI says this key has reached its limit for the day and asks you to wait about 8 minutes. '
        + 'Until then you can pick another model under Providers & keys.');
    // Google states a wait of seconds even for a quota that counts per day. That wait is not passed on.
    assert.equal(told(sample(GOOGLE, 'PerDay'), GEMINI),
        'Daily limit reached | Google says this key has reached its limit for the day. '
        + 'Try again tomorrow, or pick another model under Providers & keys.');
    assert.equal(told(sample(OPENAI, 'Request too large'), GPT),
        "Too big for this key's rate limit | OpenAI says this one request is more than this key may send per minute, so waiting will not help. "
        + 'Start a new chat or attach fewer files.');
    assert.equal(told(sample(OPENROUTER, '429 Provider returned error'), ROUTED),
        'Too many requests right now | OpenRouter passed on a "too many requests" error from the company that runs this model. '
        + 'Wait a minute and try again, or pick another model under Providers & keys.');
});

test('a wait the provider states is passed on in round numbers', () => {
    assert.match(explain(sample(OPENAI, 'try again in 1.4s'), GPT).detail, /It asks you to wait a moment before trying again\.$/);
    assert.match(explain(sample(GOOGLE, 'retry in 39.553270582s'), GEMINI).detail, /It asks you to wait about 40 seconds before trying again\.$/);
    assert.match(explain('429 Rate limit reached. Please try again in 6m0s.', GPT).detail, /wait about 6 minutes before/);
    assert.match(explain('429 Rate limit reached. Please try again in 2h30m.', GPT).detail, /wait about 3 hours before/);
    assert.match(explain('429 Rate limit reached. Please retry after 20 seconds.', GPT).detail, /wait about 20 seconds before/);
    assert.match(explain('429 Rate limit reached. Try again later.', GPT).detail, /Wait a minute and try again\.$/);
    // A wait that cannot be read is not passed on as a number.
    assert.match(explain('429 Rate limit reached. Try again in 3 turns.', GPT).detail, /Wait a minute and try again\.$/);
});

test('a provider that is down is told apart from the company behind an OpenRouter model', () => {
    assert.equal(told(sample(ANTHROPIC, '529 '), CLAUDE),
        'Anthropic is busy or having problems | Anthropic could not handle the request just now. Wait a minute and try again.');
    // Busy stays busy when it comes with the status for too many requests, as in OpenAI's older documentation.
    assert.equal(explain('429 The engine is currently overloaded, please try again later', GPT).kind, 'overloaded');
    // In the middle of a streamed reply there is no status, only the words.
    assert.equal(explain(sample(OPENROUTER, 'Internal Server Error'), ROUTED).kind, 'overloaded');
    assert.equal(explain(sample(OPENAI, ': server_error'), GPT).kind, 'overloaded');
    assert.equal(explain(sample(OPENAI, 'server had an error').replace(/^\d+ /, ''), GPT).kind, 'overloaded');
    // Anthropic's error type for "an unexpected error has occurred internal to Anthropic's systems", whatever the message next to it says.
    assert.equal(explain('{"type":"error","error":{"type":"api_error","message":"Something unexpected happened"}}', CLAUDE).kind, 'overloaded');
    assert.equal(told(sample(OPENROUTER, '502 Provider returned error'), ROUTED),
        "The model's host returned an error | OpenRouter passed on an error from the company that runs this model, and the details did not come with it. "
        + 'Try again, or pick another model under Providers & keys.');
    // The status of such an answer is the other company's: a 401 or a 402 there is not about this key or this account.
    for (const status of [400, 401, 402, 403, 404]) {
        const passedOn = explain(`${status} Provider returned error`, ROUTED);
        assert.equal(passedOn.kind, 'unknown', String(status));
        assert.equal(passedOn.title, "The model's host returned an error", String(status));
    }
});

test('model problems point to the model choice', () => {
    assert.equal(told(sample(OPENAI, 'gpt-9-ultra'), GPT),
        'This model is not available | OpenAI could not find this model, or does not offer it to this key. '
        + 'It may have been renamed or retired, so pick another model under Providers & keys.');
    assert.equal(told(sample(OPENROUTER, 'data policy'), ROUTED),
        'Your privacy settings block this model | OpenRouter says none of the companies that run this model fit the privacy settings of your account. '
        + "Change them on OpenRouter's website, or pick another model under Providers & keys.");
    assert.equal(told(sample(ANY, 'non-existent language model')),
        'This model is not connected | Locker has no working connection for this model. Add its key or pick another model under Providers & keys.');
    assert.equal(told(sample(OPENROUTER, 'support tool use'), ROUTED),
        'This model cannot use tools | OpenRouter says this model cannot call tools, so the agent cannot read or edit your files with it. '
        + 'Pick another model under Providers & keys.');
    // The wording of Ollama, for a model that is reached through some other OpenAI-compatible provider.
    assert.equal(explain('400 registry.ollama.ai/library/llama3:latest does not support tools', 'ollama/llama3').kind, 'no-tool-support');
    // One tool or one tool setting that a model does not take is not "no tools at all".
    assert.equal(explain(sample(ANTHROPIC, 'does not support tool types'), CLAUDE).kind, 'unknown');
    assert.equal(explain(sample(ANTHROPIC, 'tool_choice'), CLAUDE).kind, 'unknown');
});

test('problems with the conversation itself say what to change', () => {
    assert.equal(told(sample(OPENAI, 'context_length_exceeded'), GPT),
        'This chat is too big for the model | This chat, with its files and tool results, is larger than OpenAI accepts for this model in one request. '
        + 'Start a new chat, or attach fewer or smaller files.');
    assert.equal(told(sample(ANTHROPIC, 'max token limit'), CLAUDE),
        'The reply was cut off | The reply reached the limit on how long one answer can be, so it stopped early. '
        + 'Ask the model to continue, or ask for the work in smaller steps.');
    assert.equal(told(sample(GOOGLE, 'finish reason: SAFETY'), GEMINI),
        'The request was declined | The model or a content filter at Google declined this request. '
        + 'Try rewording your message, or start a new chat if it keeps happening.');
    assert.equal(told(sample(OPENAI, 'Country, region'), GPT),
        'Not available in your region | OpenAI says it does not offer this service in your country or region. '
        + 'You can connect another provider under Providers & keys.');
    assert.equal(explain(sample(GOOGLE, 'User location is not supported'), GEMINI).title, 'Not available in your region');
    // The finish reasons that Google documents as a block read as declined. The others say nothing about the cause.
    for (const reason of ['SAFETY', 'RECITATION', 'LANGUAGE', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY', 'IMAGE_PROHIBITED_CONTENT', 'IMAGE_RECITATION']) {
        assert.equal(explain(`Unexpected finish reason: ${reason}`, GEMINI).kind, 'refusal', reason);
    }
    for (const reason of ['OTHER', 'UNEXPECTED_TOOL_CALL', 'NO_IMAGE', 'IMAGE_OTHER', 'FINISH_REASON_UNSPECIFIED']) {
        assert.equal(explain(`Unexpected finish reason: ${reason}`, GEMINI).kind, 'unknown', reason);
    }
});

test('connection problems are told apart, and a stopped request is not one of them', () => {
    assert.equal(told(sample(ANTHROPIC, 'ENOTFOUND'), CLAUDE),
        'No connection to Anthropic | Could not reach Anthropic. Check your internet connection and try again.');
    assert.equal(told(sample(ANTHROPIC, 'Request timed out.'), CLAUDE),
        'Anthropic took too long to answer | No answer came back from Anthropic in time. '
        + 'Try again, and check your internet connection if it keeps happening.');
    assert.equal(told(sample(ANTHROPIC, 'terminated'), CLAUDE),
        'The connection was lost | The connection to Anthropic dropped before the reply was complete. '
        + 'Check your internet connection and try again.');
    assert.equal(told(sample(ANTHROPIC, 'self-signed'), CLAUDE),
        'No secure connection to Anthropic | A secure connection to Anthropic could not be set up. '
        + "This can happen on school or work networks that filter traffic, or when this computer's date and time are wrong.");
    assert.equal(told('Canceled', CLAUDE),
        'The reply was stopped | This reply was stopped before it finished. Send your message again when you want a full answer.');
    for (const raw of ['Chat request canceled', 'Request was aborted.', 'This operation was aborted', 'The operation was aborted']) {
        assert.equal(explain(raw, CLAUDE).kind, 'cancelled', raw);
    }
    // An abort that a timeout caused is not the user stopping the reply.
    assert.equal(explain('Request timed out. | This operation was aborted', GPT).kind, 'network');
    assert.equal(explain('The operation was aborted due to timeout', GPT).kind, 'unknown');
});

test('each wording of a connection problem gets the explanation that fits it', () => {
    const unreachable = [
        sample(ANY, 'ENOTFOUND api.example.com'), sample(ANTHROPIC, 'ECONNREFUSED'), sample(GOOGLE, 'ECONNREFUSED'), sample(OPENAI, 'EAI_AGAIN'),
        sample(ANTHROPIC, 'API: Connection error.'),
        // Node's error names say enough on their own, without "fetch failed" in front.
        'getaddrinfo ENOTFOUND api.openai.com', 'connect ECONNREFUSED 127.0.0.1:443', 'connect ENETUNREACH 2606:4700::6812:1a78:443', 'connect EHOSTUNREACH 192.0.2.1:443'
    ];
    const slow = [
        sample(ANY, 'ETIMEDOUT'), sample(ANY, 'UND_ERR_CONNECT_TIMEOUT'), sample(ANY, 'UND_ERR_HEADERS_TIMEOUT'), sample(ANY, 'UND_ERR_BODY_TIMEOUT'),
        sample(GOOGLE, 'Connect Timeout Error'), sample(ANTHROPIC, 'Request timed out.'), sample(OPENAI, 'Request timed out.'), 'connect ETIMEDOUT 192.0.2.1:443'
    ];
    const lost = [
        sample(ANY, 'fetch failed | ECONNRESET'), sample(ANTHROPIC, 'fetch failed | other side closed'), sample(ANTHROPIC, 'terminated | other side closed'),
        'terminated', 'read ECONNRESET'
    ];
    const notSecure = [
        sample(ANY, 'self-signed certificate in certificate chain'), sample(ANY, 'CERT_HAS_EXPIRED'), sample(ANY, 'DEPTH_ZERO_SELF_SIGNED_CERT'),
        sample(GOOGLE, 'self-signed certificate'), sample(OPENAI, 'wrong version number')
    ];
    unreachable.forEach(raw => assert.equal(explain(raw).title, 'No connection to the provider', raw));
    slow.forEach(raw => assert.equal(explain(raw).title, 'The provider took too long to answer', raw));
    lost.forEach(raw => assert.equal(explain(raw).title, 'The connection was lost', raw));
    notSecure.forEach(raw => assert.equal(explain(raw).title, 'No secure connection to the provider', raw));
    // A word that only contains "cert" is not about a certificate.
    assert.equal(explain('fetch failed | concert hall').title, 'No connection to the provider');
});

test('only problems that pass on their own are marked as worth sending again', () => {
    const retryable = (raw: string): boolean => explain(raw, GPT).retryable;
    assert.equal(retryable('429 Too Many Requests'), true);
    assert.equal(retryable('503 Service Unavailable'), true);
    assert.equal(retryable('fetch failed'), true);
    assert.equal(retryable('Canceled'), true);
    assert.equal(retryable(sample(OPENROUTER, 'in-flight requests')), true);
    assert.equal(retryable(sample(ANTHROPIC, 'Request timed out.')), true);
    assert.equal(retryable(sample(ANTHROPIC, 'terminated')), true);
    // What OpenRouter passes on from the company behind a model: worth another try when that company is busy or down.
    assert.equal(retryable(sample(OPENROUTER, '429 Provider returned error')), true);
    assert.equal(retryable(sample(OPENROUTER, '502 Provider returned error')), true);
    assert.equal(retryable(sample(OPENROUTER, '400 Provider returned error')), false);
    assert.equal(retryable('fetch failed | CERT_HAS_EXPIRED'), false);
    assert.equal(retryable(sample(OPENROUTER, 'free-models-per-day')), false);
    assert.equal(retryable(sample(OPENAI, 'Request too large')), false);
    assert.equal(retryable('401 Unauthorized'), false);
    assert.equal(retryable('something odd'), false);
});

test('a status code alone is not read as more than it says', () => {
    assert.equal(explain('404 Not Found', GPT).kind, 'unknown');
    assert.equal(explain('400 Bad Request', GPT).kind, 'unknown');
    assert.equal(explain('401', GPT).title, 'The API key was not accepted');
    assert.equal(explain('403 Forbidden', GPT).title, 'Not allowed by OpenAI');
    assert.equal(explain('402 Payment Required', GPT).kind, 'no-credit');
    assert.equal(explain('413 Payload Too Large', GPT).kind, 'context-too-long');
    assert.equal(explain('429', GPT).kind, 'rate-limit');
    assert.equal(explain('500 Internal Server Error', GPT).kind, 'overloaded');
    assert.equal(explain('529', CLAUDE).kind, 'overloaded');
});

test('words that only look like another problem do not mislead', () => {
    // ECONNREFUSED is not a refusal and ENOTFOUND is not a missing model.
    assert.equal(explain('fetch failed | connect ECONNREFUSED 127.0.0.1:443', GPT).kind, 'network');
    assert.equal(explain('fetch failed | getaddrinfo ENOTFOUND api.openai.com', GPT).kind, 'network');
    // What a server answered stays its answer, also when it mentions a timeout or a certificate.
    assert.equal(explain('400 The certificate of the image URL could not be verified, the download timed out', GPT).kind, 'unknown');
    // A limit on max_tokens in the request is not a reply that was cut off, and not a chat that is too long.
    assert.equal(explain('400 max_tokens: 100000 > 64000, which is the maximum allowed number of output tokens for claude-x', CLAUDE).kind, 'unknown');
    // A sentence about a timeout does not say that it was the provider's.
    assert.equal(explain('The task timed out after 120 seconds', GPT).kind, 'unknown');
    // Where a status says that the request itself is wrong, "overloaded" and "server error" belong to some other sentence.
    assert.equal(explain('400 Tool names must be unique: overloaded', GPT).kind, 'unknown');
    assert.equal(explain('400 Unknown field: server_error', GPT).kind, 'unknown');
    assert.equal(explain("400 Invalid value: 'rate_limit_exceeded'. Supported values are: 'auto' and 'none'.", GPT).kind, 'unknown');
    // Without a status, only the providers' own codes and whole sentences count.
    assert.equal(explain('MCP server error: connection closed', GPT).kind, 'unknown');
    assert.equal(explain('GitHub API rate limit exceeded for 203.0.113.7', GPT).kind, 'unknown');
    // A tool description that is too long is not a chat that is too long.
    assert.equal(explain(sample(OPENAI, 'string too long'), GPT).kind, 'unknown');
    // "Failed to fetch" with an address is what a tool says about a web page, not what Node says about the provider.
    assert.equal(explain('Failed to fetch https://example.com/page: 404', GPT).kind, 'unknown');
    // A prefix of Theia AI's own clients does not hide the status behind it, and is not shown.
    assert.equal(explain('Failed to get response from Anthropic API: 500 status code (no body)', CLAUDE).kind, 'overloaded');
    for (const prefix of ['Anthropic API request failed', 'Gemini API request failed', 'Failed to get response from Anthropic API', 'Failed to get response from Gemini API']) {
        assert.equal(explain(`${prefix}: Unknown error`).detail, 'The error was: Unknown error', prefix);
    }
});

test('a web page instead of an answer is judged by its status alone', () => {
    const blocked = explain(sample(OPENAI, 'Attention Required'), GPT);
    assert.equal(blocked.kind, 'unknown');
    assert.match(blocked.detail, /^A web page came back instead of an answer from OpenAI \(HTTP 403\): Attention Required! \| Cloudflare Sorry, you have been blocked/);
    assert.doesNotMatch(blocked.detail, /margin|_cf_translation|blocked_by/);
    assert.equal(explain(sample(GOOGLE, 'Attention Required'), GEMINI).kind, 'unknown');
    // A page that asks for a login is not the provider turning the key down.
    assert.match(explain(sample(OPENAI, '401 Authorization Required'), GPT).detail,
        /^A web page came back instead of an answer from OpenAI \(HTTP 401\): 401 Authorization Required/);
    assert.equal(explain(sample(ANTHROPIC, '413 Request Entity Too Large'), CLAUDE).kind, 'context-too-long');
    assert.equal(explain(sample(GOOGLE, '502 Bad Gateway'), GEMINI).kind, 'overloaded');
    // The words of a page are not the provider's: a filter on the network that names itself is not the model declining.
    const filtered = explain('403 <html><head><title>Access denied</title></head><body><h1>Blocked</h1>'
        + '<p>This site is blocked by the content filter of your network.</p></body></html>', GPT);
    assert.equal(filtered.kind, 'unknown');
    assert.equal(filtered.detail,
        'A web page came back instead of an answer from OpenAI (HTTP 403): Access denied Blocked This site is blocked by the content filter of your network.');
    // And the data in the script of a page is not the body of an answer.
    const scripted = explain('403 <!DOCTYPE html><html><head><title>Access denied</title></head><body>'
        + '<script type="application/json">{"code":404,"message":"model not found"}</script></body></html>', GPT);
    assert.equal(scripted.detail, 'A web page came back instead of an answer from OpenAI (HTTP 403): Access denied');
});

test('an unknown error keeps the words of the provider, shortened and without JSON', () => {
    assert.deepEqual(explain('400 {"error":{"message":"Something   odd\\nhappened","type":"odd_error","code":null}}', GPT), {
        kind: 'unknown',
        title: 'Something went wrong',
        detail: 'OpenAI returned an error (HTTP 400): Something odd happened',
        retryable: false,
        openProviders: false
    });
    assert.equal(explain('something odd', GPT).detail, 'The error was: something odd');
    assert.equal(explain('', GPT).detail, 'The request failed and no reason was given.');
    assert.equal(explain('418', GPT).detail, 'OpenAI returned an error (HTTP 418) and did not say why.');
    // What the SDKs write when an answer had no body is not a reason.
    assert.equal(explain('400 status code (no body)', CLAUDE).detail, 'Anthropic returned an error (HTTP 400) and did not say why.');
    assert.equal(explain('(no status code or body)', GPT).detail, 'The request failed and no reason was given.');
    // A body without a message: its short texts, never the JSON itself.
    assert.equal(explain('400 {"error":{"type":"odd_error","param":"x","code":null,"line":7}}', GPT).detail,
        'OpenAI returned an error (HTTP 400): type: odd_error, param: x');
    // JSON that was cut off on the way.
    assert.equal(explain('400 {"error":{"message":"cut off here","type":"odd', GPT).detail, 'OpenAI returned an error (HTTP 400): cut off here');
    assert.equal(explain('400 {"error":{"message":"cut off in the mid', GPT).detail, 'OpenAI returned an error (HTTP 400) and did not say why.');

    // OpenRouter and Google repeat the HTTP status in the body, as `code`. A number of some other kind there is not a status.
    assert.equal(explain('{"error":{"code":503,"message":"Try again later"}}', ROUTED).kind, 'overloaded');
    assert.equal(explain('{"error":{"code":1020,"message":"Access denied"}}', ROUTED).detail, 'OpenRouter returned an error: Access denied');
    assert.equal(explain('{"error":{"code":13,"message":"Internal error encountered."}}', GEMINI).detail, 'Google returned an error: Internal error encountered.');
    // Theia AI appends the code of an error to its message. A body is still read when something follows it.
    assert.equal(explainChatError(Object.assign(new Error('{"error":{"code":503,"message":"Try again later"}}'), { code: 'E_ODD' }), { modelId: ROUTED }).kind, 'overloaded');
    // A body that was built to be endless is given up on, and does not use up the stack.
    assert.equal(explain(`400 ${'{"a":'.repeat(50000)}1${'}'.repeat(50000)}`, GPT).detail, 'OpenAI returned an error (HTTP 400) and did not say why.');

    const prefix = 'OpenAI returned an error (HTTP 400): ';
    const long = explain(`400 ${'a very long story '.repeat(40)}`, GPT).detail;
    assert.ok(long.startsWith(`${prefix}a very long story a very`), long);
    assert.ok(long.length <= prefix.length + 300, long);
    assert.match(long, /\u2026$/);
});

test('nothing that looks like a key is shown', () => {
    const anthropicKey = 'sk-ant-api03-FAKEFAKEFAKEFAKEFAKEFAKE-0000';
    const googleKey = 'AIzaSyFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE00';
    assert.equal(redactKeys(`keys ${anthropicKey} and ${googleKey}.`), 'keys [key hidden] and [key hidden].');
    assert.equal(redactKeys('Incorrect API key provided: sk-proj-********************************************0000.'), 'Incorrect API key provided: [key hidden].');
    assert.equal(redactKeys('Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.e30.abc123'), 'Authorization: Bearer [key hidden]');
    assert.equal(redactKeys('x-api-key: 0123456789abcdef0123'), 'x-api-key: [key hidden]');
    assert.equal(redactKeys('POST https://example.test/v1/models?key=0123456789abcdef&alt=sse'), 'POST https://example.test/v1/models?key=[key hidden]&alt=sse');
    // A token is hidden whole, also when a part of it looks like a key of its own.
    assert.equal(redactKeys('Authorization: Bearer abc123.sk-9f8e7d6c5b4a3210'), 'Authorization: Bearer [key hidden]');
    const ordinary = 'A task-list: use Bearer auth (Authorization: Bearer YOUR_KEY). Invalid API key: authentication_error';
    assert.equal(redactKeys(ordinary), ordinary);

    const shown = explain(`400 The key ${anthropicKey} cannot be used with the header "Authorization: Bearer ${googleKey}"`, CLAUDE);
    assert.equal(shown.kind, 'unknown');
    assert.equal(shown.detail, 'Anthropic returned an error (HTTP 400): The key [key hidden] cannot be used with the header "Authorization: Bearer [key hidden]"');
});

test('strings, plain objects and errors with causes are read like errors', () => {
    assert.equal(explainChatError('429 Too Many Requests', { modelId: GPT }).kind, 'rate-limit');
    assert.equal(explainChatError({ status: 429, error: { message: 'Slow down' } }).kind, 'rate-limit');
    assert.equal(explainChatError(Object.assign(new Error('Something broke'), { status: 503 })).kind, 'overloaded');
    assert.equal(explainChatError(Object.assign(new Error('429 You exceeded your current quota'), { code: 'insufficient_quota' })).kind, 'no-credit');
    const nested = new Error('Connection error.', {
        cause: new TypeError('fetch failed', { cause: Object.assign(new Error('getaddrinfo ENOTFOUND api.anthropic.com'), { code: 'ENOTFOUND' }) })
    });
    assert.equal(explainChatError(nested, { modelId: CLAUDE }).title, 'No connection to Anthropic');
    assert.equal(explainChatError(new Error('fetch failed', { cause: Object.assign(new Error('certificate has expired'), { code: 'CERT_HAS_EXPIRED' }) })).title,
        'No secure connection to the provider');
    // Theia AI's own example of a cause that is a string, and a cause that has a code and no message.
    assert.equal(explainChatError(Object.assign(new Error('fetch failed'), { cause: 'connect ECONNREFUSED 127.0.0.1:11434' })).title, 'No connection to the provider');
    assert.equal(explainChatError(new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } })).title, 'No connection to the provider');
    // Node's error for several failed attempts has a code and an empty message. An empty message alone adds nothing.
    assert.equal(explainChatError(Object.assign(new AggregateError([], ''), { code: 'E_ODD' })).detail, 'The error was: E_ODD');
    assert.equal(explainChatError(new Error('', { cause: new Error('Request was aborted.') })).kind, 'cancelled');
    // Theia AI's chat agent joins an error and its causes into one message, puts that into a new error and keeps the original as its cause.
    const original = new Error('Something odd', { cause: Object.assign(new Error('underneath'), { code: 'E_ODD' }) });
    const shown = Object.assign(new Error('Something odd | underneath: E_ODD'), { cause: original });
    assert.equal(explainChatError(shown).detail, 'The error was: Something odd | underneath: E_ODD');
    // Causes that lead back to the error they started from.
    const first = new Error('first');
    first.cause = new Error('second', { cause: first });
    assert.equal(explainChatError(first).detail, 'The error was: first | second');
    // A thrown object that is not an error is read as the body of an answer.
    assert.equal(explainChatError({ error: { code: 401, message: 'Invalid credentials' } }).title, 'The API key was not accepted');
    assert.equal(explainChatError(undefined).detail, 'The request failed and no reason was given.');
    assert.equal(explainChatError(JSON.parse('null')).detail, 'The request failed and no reason was given.');
    assert.equal(explainChatError(42).detail, 'The error was: 42');
});
