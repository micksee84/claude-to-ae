function designSync(args){
  var comp=null,i;
  for(i=1;i<=app.project.numItems;i++){var it=app.project.item(i); if(it instanceof CompItem&&it.name==="Sample Poster"){comp=it;}}
  for(i=1;i<=comp.numLayers;i++){
    var l=comp.layer(i);
    if(l.comment.indexOf("cd:Title.t0")===0){
      var pos=l.property("ADBE Transform Group").property("ADBE Position");
      pos.setValueAtTime(0,[80,80]); pos.setValueAtTime(1,[300,80]);
      return JSON.stringify({keys:pos.numKeys,comment:l.comment});
    }
  }
  return JSON.stringify({error:"Title layer not found"});
}
