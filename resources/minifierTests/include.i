&SCOPED-DEFINE label "value  with spaces"

/* Include arguments and boundaries must survive. */
{include.i &arg="a b"}
MESSAGE "outside".

&IF DEFINED(label) > 0 &THEN
/* This entire conditional region is opaque to the vendored grammar. */
MESSAGE "{&label}".
&ELSE
MESSAGE "other".
&ENDIF
