/* formatterSettingsOverride */
/*  { "AblFormatter.blockFormatting": true}*/

CLASS Data.Calculate INHERITS Base.Thing:
    DEFINE PUBLIC PROPERTY x AS INTEGER NO-UNDO
        GET.
        SET.
END CLASS.

CLASS Data.Other.
    CONSTRUCTOR PUBLIC Other():
        MESSAGE "hi".
    END CONSTRUCTOR.
END CLASS.
