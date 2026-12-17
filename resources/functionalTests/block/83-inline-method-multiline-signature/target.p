/* formatterSettingsOverride */
/*  { "AblFormatter.blockFormatting": true,
      "AblFormatter.functionParameterFormatting": false}*/

CLASS C:
    METHOD PUBLIC VOID showValue(
        INPUT value AS INTEGER
    ):
        MESSAGE value.
        MESSAGE "Done".
        RETURN.
    END METHOD.
END CLASS.
