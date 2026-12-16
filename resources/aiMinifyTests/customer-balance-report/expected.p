DEFINE VARIABLE iCount AS INTEGER NO-UNDO.
DEFINE VARIABLE dTotal AS DECIMAL NO-UNDO.
FOR EACH Customer NO-LOCK WHERE
         Customer.Balance > 1000:
    DISPLAY Customer.Name Customer.Balance.
    iCount = iCount + 1.
    dTotal = dTotal + Customer.Balance.
END.
MESSAGE "Matched:" iCount "Total:" dTotal VIEW-AS ALERT-BOX.