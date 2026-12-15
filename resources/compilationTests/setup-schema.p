DEFINE VARIABLE tableCount AS INTEGER NO-UNDO.
PROPATH = "/inputs/bootstrap," + PROPATH.
OUTPUT TO "/work/schema-load.txt" UNBUFFERED APPEND.
CASE SESSION:PARAMETER:
    WHEN "temp-db" THEN DO:
        RUN prodict/load_df.p ("/inputs/bootstrap/adettdb/temp-db.df").
        RUN prodict/load_df.p ("/inputs/bootstrap/adettdb/temp-db-ctrl.df").
    END.
    WHEN "ab" THEN RUN prodict/load_df.p ("/inputs/bootstrap/adeuib/ab.df").
    WHEN "sports" THEN RUN prodict/load_df.p ("/sports.df").
END CASE.
FOR EACH _File NO-LOCK WHERE _File._File-Number > 0 AND _File._File-Number < 32000:
    tableCount = tableCount + 1.
END.
PUT UNFORMATTED "SCHEMA|" SESSION:PARAMETER "|" tableCount SKIP.
OUTPUT CLOSE.
QUIT.
