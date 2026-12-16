DEFINE VARIABLE i       AS INTEGER   NO-UNDO.
DEFINE VARIABLE cStatus AS CHARACTER NO-UNDO.
DO i = 1 TO 5:
    CASE i:
        WHEN 1 THEN
            cStatus = "new".
        WHEN 2 OR WHEN 3 THEN
            cStatus = "open".
        WHEN 4 THEN
            cStatus = "closed".
        OTHERWISE
            cStatus = "unknown".
    END CASE.
    DISPLAY i cStatus.
END.