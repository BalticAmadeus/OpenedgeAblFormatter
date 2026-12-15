DEFINE VARIABLE sourceFile AS CHARACTER NO-UNDO.
DEFINE VARIABLE moduleName AS CHARACTER NO-UNDO.
DEFINE VARIABLE previousModule AS CHARACTER NO-UNDO.
DEFINE VARIABLE extraRoots AS CHARACTER NO-UNDO.
DEFINE VARIABLE gatewayKind AS CHARACTER NO-UNDO.
DEFINE VARIABLE previousGateway AS CHARACTER NO-UNDO.
DEFINE VARIABLE sourcePropath AS CHARACTER NO-UNDO.
DEFINE VARIABLE fileCount AS INTEGER NO-UNDO.
DEFINE VARIABLE messageIndex AS INTEGER NO-UNDO.
DEFINE VARIABLE messageCount AS INTEGER NO-UNDO.
DEFINE VARIABLE failed AS LOGICAL NO-UNDO.
DEFINE STREAM inputFiles.
DEFINE STREAM results.
DEFINE STREAM rootsFile.

INPUT STREAM rootsFile FROM "/work/roots.txt".
IMPORT STREAM rootsFile UNFORMATTED extraRoots.
INPUT STREAM rootsFile CLOSE.

CREATE ALIAS DICTDB2 FOR DATABASE DICTDB.
CREATE ALIAS SRCSH FOR DATABASE DICTDB.
CREATE ALIAS TRGSH FOR DATABASE DICTDB.
CREATE ALIAS QBF$0 FOR DATABASE DICTDB.
CREATE ALIAS QBF$1 FOR DATABASE DICTDB.
CREATE ALIAS QBF$2 FOR DATABASE DICTDB.
CREATE ALIAS QBF$3 FOR DATABASE DICTDB.
CREATE ALIAS QBF$4 FOR DATABASE DICTDB.
CREATE ALIAS QBF$5 FOR DATABASE DICTDB.
CREATE ALIAS RESULTSDB FOR DATABASE DICTDB.
CREATE ALIAS TINYDICT FOR DATABASE DICTDB.

OUTPUT STREAM results TO "/work/diagnostics.tsv" UNBUFFERED.
PUT STREAM results UNFORMATTED "VERSION" CHR(9) PROVERSION SKIP.
INPUT STREAM inputFiles FROM "/work/sources.txt".
REPEAT:
    IMPORT STREAM inputFiles UNFORMATTED sourceFile.
    moduleName = ENTRY(1, sourceFile, "/").
    IF moduleName <> previousModule THEN DO:
        IF CONNECTED("ab") THEN DISCONNECT ab.
        IF CONNECTED("temp-db") THEN DISCONNECT temp-db.
        IF CONNECTED("sports") THEN DISCONNECT sports.
        IF moduleName = "adeuib" THEN CONNECT "/work/db/ab" -1 -ld ab.
        IF LOOKUP(moduleName, "adm2,protools,adeuib") > 0 THEN
            CONNECT "/work/db/temp-db" -1 -ld temp-db.
        IF LOOKUP(moduleName, "adm,web") > 0 THEN CONNECT "/work/db/sports" -1 -ld sports.
        previousModule = moduleName.
    END.
    PROPATH = ",/inputs,/inputs/src,/inputs/src/wrappers," + extraRoots.
    IF LOOKUP(moduleName, "adeuib,protools") > 0 THEN
        PROPATH = PROPATH + ",/inputs/src/" + moduleName.

    gatewayKind = "".
    IF moduleName = "prodict" AND NUM-ENTRIES(sourceFile, "/") > 2 THEN DO:
        IF LOOKUP(ENTRY(2, sourceFile, "/"), "mss,odb,ora") > 0 THEN
            gatewayKind = ENTRY(2, sourceFile, "/").
    END.
    IF gatewayKind <> previousGateway THEN DO:
        sourcePropath = PROPATH.
        PROPATH = "/inputs/bootstrap".
        IF previousGateway <> "" THEN RUN adebuild/nogatewy.p.
        IF gatewayKind <> "" THEN RUN VALUE("adebuild/comp" + gatewayKind + ".p").
        PROPATH = sourcePropath.
        previousGateway = gatewayKind.
    END.

    /* Absolute class paths avoid treating the module directory as a namespace. */
    IF sourceFile MATCHES "*.cls" THEN
        COMPILE VALUE("/inputs/src/" + sourceFile) SAVE INTO "/work/rcode" NO-ERROR.
    ELSE
        COMPILE VALUE(sourceFile) SAVE INTO "/work/rcode" NO-ERROR.
    ASSIGN
        failed = COMPILER:ERROR
        messageCount = ERROR-STATUS:NUM-MESSAGES.
    PUT STREAM results UNFORMATTED "RESULT" CHR(9) sourceFile CHR(9)
        failed CHR(9) messageCount SKIP.
    DO messageIndex = 1 TO messageCount:
        PUT STREAM results UNFORMATTED "MESSAGE" CHR(9) sourceFile CHR(9)
            ERROR-STATUS:GET-NUMBER(messageIndex) CHR(9)
            REPLACE(REPLACE(REPLACE(ERROR-STATUS:GET-MESSAGE(messageIndex),
                CHR(10), " "), CHR(13), " "), CHR(9), " ") SKIP.
    END.
    fileCount = fileCount + 1.
END.
INPUT STREAM inputFiles CLOSE.
PUT STREAM results UNFORMATTED "COMPLETE" CHR(9) fileCount SKIP.
OUTPUT STREAM results CLOSE.
QUIT.
