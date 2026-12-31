/* formatterSettingsOverride */
/*  { "AblFormatter.assignFormatting": true,
"AblFormatter.assignFormattingAssignLocation": "New",
"AblFormatter.assignFormattingAlignRightExpression": "Yes",
"AblFormatter.assignFormattingEndDotLocation": "New aligned",
"AblFormatter.expressionFormatting": false}*/

ASSIGN
    var1   = var2
    &IF {&DELIM} <> ",":U &THEN
      tbllist = REPLACE (tbllist, {&DELIM}, ",":U)
    &ENDIF
    change = yes
    .
