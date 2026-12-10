/* Keep this documentation unless stripping comments. */
DEFINE VARIABLE x AS INTEGER NO-UNDO.

x = 10 - 2.
FOR EACH Customer NO-LOCK:
    // The following line must remain executable.
    MESSAGE Customer.Name "a  ~n ~t ~"quoted~"" 'single  ~'quote~''.
END.

DEFINE VARIABLE y AS INTEGER NO-UNDO.
y = x - 1.
/* block comment */
MESSAGE "/* string, not comment */ // <|endoftext|>".
