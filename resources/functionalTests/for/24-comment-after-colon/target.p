/* formatterSettingsOverride */
/*  { "AblFormatter.forFormatting": true,
"AblFormatter.bodyFormatting": true}*/

FOR EACH Customer NO-LOCK WHERE
         Customer.Balance > 1000: // only big balances
    iCount = iCount + 1.
END.
FOR EACH Customer NO-LOCK: /* block */
    iCount = 2.
END.