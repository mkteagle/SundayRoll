# Importer database outage handling

Staged and resume importers retry individual database operations after transient
PostgreSQL connection errors. Delays are 5, 10, 20, 40 and 60 seconds; the same
operation stays on the same item throughout. SQLSTATE connection/recovery/overload
errors and known driver connection messages are eligible. Authentication errors,
invalid SQL and unrelated exceptions are not automatically retried.

After exhaustion, the import pass exits unsuccessfully without marking the current
or subsequent files as bad media. The existing supervisor retries the pass later.
Startup catalog reconciliation uses the same bounded retries. Existing checkpoint
receipts remain durable; no checkpoint reset happens because PostgreSQL is offline.

Remote uploads are never inside the retry closure. Accepted Flickr IDs are written
atomically under `/app/data/import-flickr-results/` before catalog writes. A later
pass uses the saved ID to finish database registration instead of uploading again.
Receipts bind the Kindred photo and Flickr owner, contain no credentials, and must
be backed up with the importer state. Malformed or mismatched receipts fail closed.
This handles database outages after an accepted response; a crash between remote
acceptance and saving its receipt remains an ambiguous remote-upload outcome and
requires the broader upload reconciliation work.
